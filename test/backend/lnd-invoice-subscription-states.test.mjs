import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, afterEach, beforeEach, mock } from 'node:test';

import { getInfo } from '../../backend/controllers/lnd/getInfo.js';
import { Common } from '../../backend/utils/common.js';
import { WSServer } from '../../backend/utils/webSocketServer.js';

// LND streams every state an invoice goes through on /v2/invoices/subscribe/<hash> and closes
// the stream after a final one (SETTLED or CANCELED). The states in between differ by invoice
// type and LND version: none, ACCEPTED (hold invoices), PENDING_SETTLE, or both. The browser is
// told about each update when it arrives, and the last thing it hears is the final state.

// Importing the controllers loads the websocket server, whose ping timer would otherwise keep
// the test process alive after the last test.
after(() => clearInterval(WSServer.pingInterval));

const saved = {};
beforeEach(() => {
  Object.assign(saved, { nodes: Common.nodes, wss: WSServer.webSocketServer });
  Common.nodes = [];
});
afterEach(() => {
  Common.nodes = saved.nodes;
  WSServer.webSocketServer = saved.wss;
});

const HASH = Buffer.alloc(32, 7);
const PREIMAGE = Buffer.alloc(32, 9);
const update = (state, extra = {}) => JSON.stringify({ result: { r_hash: HASH.toString('base64'), r_preimage: PREIMAGE.toString('base64'), payment_request: 'lnbcrt1', state, settled: state === 'SETTLED', ...extra } }) + '\n';

// A fake LND with one pending invoice, in the given state, whose subscription stream the test
// writes to. With another status code the subscribe call fails, and the test writes its body.
const startFakeLnd = async (listedState = 'OPEN', subscribeStatus = 200) => {
  const subscribes = [];
  const server = createServer((req, res) => {
    req.on('data', () => { });
    req.on('end', () => {
      const path = req.url.split('?')[0];
      res.setHeader('Content-Type', 'application/json');
      if (path.startsWith('/v2/invoices/subscribe/')) {
        subscribes.push(res);
        res.statusCode = subscribeStatus;
        res.flushHeaders();
      } else if (path === '/v1/getinfo') {
        res.end(JSON.stringify({ version: '0.21.0-beta', alias: 'lnd' }));
      } else if (path === '/v1/invoices') {
        res.end(JSON.stringify({ invoices: [{ r_hash: HASH.toString('base64'), state: listedState }] }));
      } else {
        res.statusCode = 404;
        res.end('{}');
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    subscribes,
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); }
  };
};

const makeNode = (index, url) => {
  const macaroonPath = mkdtempSync(join(tmpdir(), 'rtl-mac-'));
  mkdirSync(macaroonPath, { recursive: true });
  writeFileSync(join(macaroonPath, 'admin.macaroon'), Buffer.from('mac-' + index));
  const options = { url: '', rejectUnauthorized: false, json: true, headers: { 'Grpc-Metadata-macaroon': Buffer.from('mac-' + index).toString('hex') } };
  return {
    index, lnNode: 'node-' + index, lnImplementation: 'LND',
    authentication: { macaroonPath, options },
    settings: { lnServerUrl: url, logLevel: 'ERROR' }
  };
};

const invoke = (handler, req) => new Promise((resolve, reject) => {
  const out = { statusCode: null, body: null };
  const answer = (payload) => { out.body = payload; resolve(out); return res; };
  const res = { status: (code) => { out.statusCode = code; return res; }, json: answer, send: answer, end: answer };
  try {
    handler(req, res, (err) => reject(err || new Error('handler called next() without answering')));
  } catch (err) {
    reject(err);
  }
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

// Subscribes to the fake node's invoice and returns its stream and what the browser was sent.
const subscribe = async (index, listedState, subscribeStatus) => {
  const lnd = await startFakeLnd(listedState, subscribeStatus);
  const sent = [];
  WSServer.webSocketServer = { clients: new Set([{ isAuthenticated: true, clientNodeIndex: index, send: (m) => sent.push(JSON.parse(m)) }]) };
  try {
    const res = await invoke(getInfo, { session: { selectedNode: makeNode(index, lnd.url) } });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    await settle();
    assert.equal(lnd.subscribes.length, 1, 'subscriptions opened for the pending invoice');
  } catch (err) {
    await lnd.close();
    throw err;
  }
  return { lnd, sent, stream: lnd.subscribes[0], states: () => sent.map((m) => m.result?.state || m) };
};

test('an invoice that passes through PENDING_SETTLE is reported settled', { timeout: 10000 }, async () => {
  const { lnd, sent, stream, states } = await subscribe(31);
  try {
    stream.write(update('OPEN'));
    stream.write(update('PENDING_SETTLE'));
    stream.end(update('SETTLED'));
    await settle();
    const last = sent[sent.length - 1];
    assert.equal(last?.type, 'invoice', JSON.stringify(sent));
    assert.equal(last.result.state, 'SETTLED', 'states sent to the browser: ' + JSON.stringify(states()));
    assert.equal(last.result.settled, true);
    // Hashes reach the browser as hex, as they do from the invoice list.
    assert.equal(last.result.r_hash, HASH.toString('hex'));
    assert.equal(last.result.r_preimage, PREIMAGE.toString('hex'));
  } finally { await lnd.close(); }
});

test('each update is sent on when it arrives, while the stream is still open', { timeout: 10000 }, async () => {
  const { lnd, stream, states } = await subscribe(32);
  try {
    stream.write(update('OPEN'));
    stream.write(update('ACCEPTED'));
    await settle();
    assert.deepEqual(states(), ['ACCEPTED'], 'a held invoice was not reported while it was held');
    stream.write(update('PENDING_SETTLE'));
    await settle();
    assert.deepEqual(states(), ['ACCEPTED', 'PENDING_SETTLE']);
    stream.end(update('SETTLED'));
    await settle();
    assert.deepEqual(states(), ['ACCEPTED', 'PENDING_SETTLE', 'SETTLED']);
  } finally { await lnd.close(); }
});

test('an update split across two chunks is read as one', { timeout: 10000 }, async () => {
  const { lnd, stream, states } = await subscribe(33);
  try {
    const settled = update('SETTLED');
    stream.write(update('OPEN') + settled.slice(0, 40));
    await settle();
    assert.deepEqual(states(), []);
    stream.end(settled.slice(40));
    await settle();
    assert.deepEqual(states(), ['SETTLED']);
  } finally { await lnd.close(); }
});

test('a cancelled invoice is reported cancelled', { timeout: 10000 }, async () => {
  const { lnd, stream, states } = await subscribe(34);
  try {
    stream.write(update('OPEN'));
    stream.end(update('CANCELED'));
    await settle();
    assert.deepEqual(states(), ['CANCELED']);
  } finally { await lnd.close(); }
});

test('an error the node sends on the stream reaches the browser as an error', { timeout: 10000 }, async () => {
  const { lnd, sent, stream } = await subscribe(35);
  try {
    stream.write(update('OPEN'));
    stream.end(JSON.stringify({ error: { code: 2, message: 'invoice registry shutting down' } }) + '\n');
    await settle();
    assert.equal(sent.length, 1, JSON.stringify(sent));
    assert.equal(typeof sent[0].error, 'string', JSON.stringify(sent[0]));
    assert.match(sent[0].error, /invoice registry shutting down/);
  } finally { await lnd.close(); }
});

// The body of a failed call is read from the stream too. It may arrive in pieces, and a piece
// may end in the middle of a character.
test('the message of a failed subscribe call reaches the browser intact', { timeout: 10000 }, async () => {
  const { lnd, sent, stream } = await subscribe(38, 'OPEN', 500);
  try {
    const body = Buffer.from(JSON.stringify({ code: 2, message: 'caf\u00e9 closed' }));
    const middleOfCharacter = body.indexOf(0xc3) + 1;
    stream.write(body.subarray(0, middleOfCharacter));
    await settle();
    stream.end(body.subarray(middleOfCharacter));
    await settle();
    assert.equal(sent.length, 1, JSON.stringify(sent));
    assert.match(sent[0].error, /^caf\u00e9 closed /);
  } finally { await lnd.close(); }
});

// A subscription past the age limit is replaced on the next getinfo. Its stream ends because RTL
// closed it, so there is neither an error nor an invoice update to report.
test('replacing a subscription that has already sent OPEN tells the browser nothing', { timeout: 10000 }, async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { lnd, sent, stream, states } = await subscribe(39);
  try {
    let closed = false;
    stream.on('close', () => { closed = true; });
    stream.write(update('OPEN'));
    await settle();
    mock.timers.tick(11 * 60 * 1000);
    await invoke(getInfo, { session: { selectedNode: makeNode(39, lnd.url) } });
    await settle();
    assert.equal(lnd.subscribes.length, 2, 'the subscription was not replaced');
    assert.equal(closed, true, 'the old stream was left open');
    assert.deepEqual(sent, [], 'replacing a stream was reported to the browser');
    // The new subscription is the one that counts from here on.
    lnd.subscribes[1].end(update('SETTLED'));
    await settle();
    assert.deepEqual(states(), ['SETTLED']);
  } finally {
    mock.timers.reset();
    await lnd.close();
  }
});

// After a restart RTL learns of unfinished invoices from the node's pending list. One that is
// already past OPEN still has updates to come.
for (const [state, index] of [['ACCEPTED', 36], ['PENDING_SETTLE', 37]]) {
  test(`a pending invoice listed as ${state} is subscribed to`, { timeout: 10000 }, async () => {
    const { lnd, stream, states } = await subscribe(index, state);
    try {
      stream.write(update(state));
      stream.end(update('SETTLED'));
      await settle();
      assert.equal(states().pop(), 'SETTLED');
    } finally { await lnd.close(); }
  });
}
