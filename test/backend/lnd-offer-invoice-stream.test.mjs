import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, afterEach, beforeEach } from 'node:test';

import { getInfo } from '../../backend/controllers/lnd/getInfo.js';
import { LNDWSClient } from '../../backend/controllers/lnd/webSocketClient.js';
import { Common } from '../../backend/utils/common.js';
import { WSServer } from '../../backend/utils/webSocketServer.js';

// LND writes the invoice of a BOLT 12 offer only once it is paid, so there is no open invoice
// to subscribe to beforehand. From LND 0.22.0, the first release with offers, RTL follows the
// node's invoice stream and sends the invoices that belong to an offer on to the browser.

after(() => clearInterval(WSServer.pingInterval));

const saved = {};
beforeEach(() => {
  Object.assign(saved, { nodes: Common.nodes, wss: WSServer.webSocketServer });
  Common.nodes = [];
  WSServer.webSocketServer = { clients: new Set() };
});
afterEach(() => {
  Common.nodes = saved.nodes;
  WSServer.webSocketServer = saved.wss;
});

const OFFER_HASH = 'b15a9c5b9465fca4c2228f5a633bce716ce52c985ef5e3646839879ef8f46ae1';
const PAYER_ID = '033de2f8a4da2b08cf97399040b7bf1e6fb46998490e5bd41c92aa6cce313bd35f';
const R_HASH = 'e986022d38077daf14dbad1d9206b95bf0c5a79351ce883c048d645217d6c6f3';
const b64 = (hex) => Buffer.from(hex, 'hex').toString('base64');
const offerInvoice = (state, addIndex, settleIndex) => ({ result: {
  memo: 'beans', r_hash: b64(R_HASH), r_preimage: b64('11'.repeat(32)), value: '21000', state, payment_request: '', add_index: String(addIndex), settle_index: String(settleIndex),
  bolt12_detail: { offer_hash: b64(OFFER_HASH), invreq_payer_id: b64(PAYER_ID), quantity: '0', payer_note: '' }
} });
const plainInvoice = (addIndex) => ({ result: { memo: 'plain', r_hash: b64('22'.repeat(32)), value: '100', state: 'OPEN', payment_request: 'lnbcrt1plain', add_index: String(addIndex), settle_index: '0' } });

// A fake LND of the given version with no pending invoices, which holds the node-wide invoice
// stream open until the test writes to it or ends it. state.offers says whether the node has
// offers switched on, state.lastAddIndex is the add index of its newest invoice (0: none).
const startFakeLnd = async (version) => {
  const streams = [];
  // state.hold names a request ('offers' or 'invoices') whose answer waits in state.held until
  // the test releases it.
  const state = { offers: true, lastAddIndex: 0, offerProbes: 0, hold: '', held: [] };
  const server = createServer((req, res) => {
    req.on('data', () => { });
    req.on('end', () => {
      const [path, query] = req.url.split('?');
      if (path === '/v1/invoices/subscribe') {
        const stream = { query: query || '', res, closed: false };
        res.on('close', () => { stream.closed = true; });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.flushHeaders();
        streams.push(stream);
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      if (path === '/v1/getinfo') {
        res.end(JSON.stringify({ version, alias: 'lnd' }));
      } else if (path === '/v2/invoices/offers' && state.hold === 'offers') {
        state.held.push(() => res.end(JSON.stringify({ offers: [], last_index_offset: '0' })));
      } else if (path === '/v1/invoices' && (query || '').includes('reversed=true') && state.hold === 'invoices') {
        state.held.push(() => res.end(JSON.stringify({ invoices: [], first_index_offset: '0', last_index_offset: '0' })));
      } else if (path === '/v2/invoices/offers') {
        state.offerProbes++;
        if (state.offers === 'error') {
          res.statusCode = 500;
          res.end(JSON.stringify({ code: 2, message: 'internal error' }));
        } else if (state.offers) {
          res.end(JSON.stringify({ offers: [], last_index_offset: '0' }));
        } else {
          res.statusCode = 400;
          res.end(JSON.stringify({ code: 9, message: 'BOLT 12 offers are disabled: start lnd with --protocol.bolt12-offers and --db.use-native-sql', details: [] }));
        }
      } else if (path === '/v1/invoices' && (query || '').includes('reversed=true')) {
        const newest = state.lastAddIndex > 0 ? [{ add_index: String(state.lastAddIndex), settle_index: '0', state: 'OPEN' }] : [];
        res.end(JSON.stringify({ invoices: newest, first_index_offset: String(state.lastAddIndex), last_index_offset: String(state.lastAddIndex) }));
      } else if (path === '/v1/invoices') {
        res.end(JSON.stringify({ invoices: [] }));
      } else {
        res.statusCode = 404;
        res.end('{}');
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    streams, state,
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); }
  };
};

const makeNode = (index, url) => {
  const macaroonPath = mkdtempSync(join(tmpdir(), 'rtl-mac-'));
  mkdirSync(macaroonPath, { recursive: true });
  writeFileSync(join(macaroonPath, 'admin.macaroon'), Buffer.from('mac-' + index));
  const options = { url: '', rejectUnauthorized: false, json: true, headers: { 'Grpc-Metadata-macaroon': Buffer.from('mac-' + index).toString('hex') } };
  return { index, lnNode: 'node-' + index, lnImplementation: 'LND', authentication: { macaroonPath, options }, settings: { lnServerUrl: url, logLevel: 'ERROR' } };
};

const callGetInfo = (node) => new Promise((resolve, reject) => {
  const out = { statusCode: null, body: null };
  const res = { status: (code) => { out.statusCode = code; return res; }, json: (payload) => { out.body = payload; resolve(out); return res; } };
  getInfo({ session: { selectedNode: node } }, res, reject);
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 300));
const browser = (index, sent) => { WSServer.webSocketServer = { clients: new Set([{ isAuthenticated: true, clientNodeIndex: index, send: (m) => sent.push(JSON.parse(m)) }]) }; };
const openStreams = (lnd) => lnd.streams.filter((s) => !s.closed).length;

test('getinfo on LND 0.22.0 follows the node\'s invoice stream once, however often it is called', { timeout: 10000 }, async () => {
  const lnd = await startFakeLnd('0.22.0-beta commit=v0.22.0-beta');
  const node = makeNode(31, lnd.url);
  try {
    for (let i = 0; i < 3; i++) {
      assert.equal((await callGetInfo(node)).statusCode, 200);
      await settle();
    }
    assert.equal(lnd.streams.length, 1);
    assert.equal(lnd.streams[0].query, '', 'the first stream asks for no backlog');
  } finally { await lnd.close(); }
});

test('getinfo on an LND older than 0.22.0 opens no invoice stream', { timeout: 10000 }, async () => {
  const lnd = await startFakeLnd('0.21.2-beta commit=v0.21.2-beta');
  const node = makeNode(32, lnd.url);
  try {
    assert.equal((await callGetInfo(node)).statusCode, 200);
    await settle();
    assert.equal(lnd.streams.length, 0);
  } finally { await lnd.close(); }
});

test('an offer\'s invoice on the stream reaches the browser with hex hashes; other invoices do not', { timeout: 10000 }, async () => {
  const lnd = await startFakeLnd('0.22.0-beta');
  const node = makeNode(33, lnd.url);
  const sent = [];
  browser(33, sent);
  try {
    await callGetInfo(node);
    await settle();
    lnd.streams[0].res.write(JSON.stringify(plainInvoice(4)) + '\n');
    lnd.streams[0].res.write(JSON.stringify(offerInvoice('OPEN', 5, 0)) + '\n' + JSON.stringify(offerInvoice('SETTLED', 5, 3)) + '\n');
    await settle();

    assert.deepEqual(sent.map((m) => m.result.state), ['OPEN', 'SETTLED']);
    assert.equal(sent[1].type, 'invoice');
    assert.equal(sent[1].source, 'LND');
    assert.equal(sent[1].result.r_hash, R_HASH);
    assert.equal(sent[1].result.r_preimage, '11'.repeat(32));
    assert.equal(sent[1].result.memo, 'beans');
    assert.deepEqual(sent[1].result.bolt12_detail, { offer_hash: OFFER_HASH, invreq_payer_id: PAYER_ID, quantity: '0', payer_note: '' });
    assert.equal(openStreams(lnd), 1, 'the stream stays open after an update');
  } finally { await lnd.close(); }
});

test('an update that arrives in pieces is sent once, whole', { timeout: 10000 }, async () => {
  const lnd = await startFakeLnd('0.22.0-beta');
  const node = makeNode(34, lnd.url);
  const sent = [];
  browser(34, sent);
  try {
    await callGetInfo(node);
    await settle();
    const line = JSON.stringify(offerInvoice('SETTLED', 5, 3)) + '\n';
    lnd.streams[0].res.write(line.slice(0, 120));
    await settle();
    assert.equal(sent.length, 0);
    lnd.streams[0].res.write(line.slice(120));
    await settle();

    assert.equal(sent.length, 1);
    assert.equal(sent[0].result.bolt12_detail.offer_hash, OFFER_HASH);
  } finally { await lnd.close(); }
});

test('a stream that ended is opened again on the next getinfo, from the last invoice it delivered', { timeout: 10000 }, async () => {
  const lnd = await startFakeLnd('0.22.0-beta');
  const node = makeNode(35, lnd.url);
  const sent = [];
  browser(35, sent);
  try {
    await callGetInfo(node);
    await settle();
    lnd.streams[0].res.write(JSON.stringify(offerInvoice('SETTLED', 5, 3)) + '\n' + JSON.stringify(plainInvoice(6)) + '\n');
    await settle();
    lnd.streams[0].res.end();
    await settle();

    await callGetInfo(node);
    await settle();
    assert.equal(lnd.streams.length, 2);
    const query = new URLSearchParams(lnd.streams[1].query);
    assert.equal(query.get('add_index'), '6');
    assert.equal(query.get('settle_index'), '3');
    assert.equal(sent.length, 1, 'no error is shown in the browser for the ended stream');
  } finally { await lnd.close(); }
});

test('a line that is not an invoice ends the stream without reaching the browser', { timeout: 10000 }, async () => {
  const lnd = await startFakeLnd('0.22.0-beta');
  const node = makeNode(36, lnd.url);
  const sent = [];
  browser(36, sent);
  try {
    await callGetInfo(node);
    await settle();
    lnd.streams[0].res.write('{"error":{"code":2,"message":"stream closed"}}\n');
    await settle();

    assert.equal(sent.length, 0);
    assert.equal(openStreams(lnd), 0);
    await callGetInfo(node);
    await settle();
    assert.equal(lnd.streams.length, 2, 'the next getinfo follows the stream again');
  } finally { await lnd.close(); }
});

test('a node whose newest invoice has an add index is followed from that invoice on', { timeout: 10000 }, async () => {
  const lnd = await startFakeLnd('0.22.0-beta');
  lnd.state.lastAddIndex = 7;
  const node = makeNode(37, lnd.url);
  try {
    await callGetInfo(node);
    await settle();
    assert.equal(lnd.streams.length, 1);
    const query = new URLSearchParams(lnd.streams[0].query);
    assert.equal(query.get('add_index'), '7');
    assert.equal(query.get('settle_index'), '0');
  } finally { await lnd.close(); }
});

test('an offer invoice the node sends again in the same state reaches the browser once', { timeout: 10000 }, async () => {
  const lnd = await startFakeLnd('0.22.0-beta');
  const node = makeNode(38, lnd.url);
  const sent = [];
  browser(38, sent);
  try {
    await callGetInfo(node);
    await settle();
    // Opened again with both indexes, the node sends an invoice paid in between once as added
    // and once as settled, both times in its settled state.
    lnd.streams[0].res.write(JSON.stringify(offerInvoice('OPEN', 5, 0)) + '\n');
    lnd.streams[0].res.write(JSON.stringify(offerInvoice('SETTLED', 5, 3)) + '\n' + JSON.stringify(offerInvoice('SETTLED', 5, 3)) + '\n');
    await settle();

    assert.deepEqual(sent.map((m) => m.result.state), ['OPEN', 'SETTLED']);
  } finally { await lnd.close(); }
});

test('a stream older than the age limit is closed and replaced on the next getinfo', { timeout: 10000 }, async () => {
  const lnd = await startFakeLnd('0.22.0-beta');
  const node = makeNode(39, lnd.url);
  try {
    await callGetInfo(node);
    await settle();
    assert.equal(openStreams(lnd), 1);
    LNDWSClient.openOfferInvoiceStreams.get(39).openedAt = Date.now() - (11 * 60 * 1000);

    await callGetInfo(node);
    await settle();
    assert.equal(lnd.streams.length, 2);
    assert.equal(lnd.streams[0].closed, true, 'the old stream is closed');
    assert.equal(lnd.streams[1].closed, false);
  } finally { await lnd.close(); }
});

test('a stream opened against a server URL the node no longer uses is closed and opened on the new one', { timeout: 10000 }, async () => {
  const oldLnd = await startFakeLnd('0.22.0-beta');
  const newLnd = await startFakeLnd('0.22.0-beta');
  const node = makeNode(40, oldLnd.url);
  try {
    await callGetInfo(node);
    await settle();
    assert.equal(openStreams(oldLnd), 1);

    node.settings.lnServerUrl = newLnd.url;
    await callGetInfo(node);
    await settle();
    assert.equal(openStreams(oldLnd), 0, 'the stream to the old URL is closed');
    assert.equal(openStreams(newLnd), 1);
  } finally { await Promise.all([oldLnd.close(), newLnd.close()]); }
});

test('the stream is closed when the node is no longer watched, and the next getinfo starts from the node\'s newest invoice', { timeout: 10000 }, async () => {
  const lnd = await startFakeLnd('0.22.0-beta');
  const node = makeNode(41, lnd.url);
  const sent = [];
  browser(41, sent);
  try {
    await callGetInfo(node);
    await settle();
    lnd.streams[0].res.write(JSON.stringify(offerInvoice('SETTLED', 5, 3)) + '\n');
    await settle();

    LNDWSClient.disconnect(node);
    await settle();
    assert.equal(openStreams(lnd), 0);

    // Paid while nobody was watching: the next browser loads the invoices itself, so these are
    // not announced to it.
    lnd.state.lastAddIndex = 9;
    await callGetInfo(node);
    await settle();
    assert.equal(lnd.streams.length, 2);
    const query = new URLSearchParams(lnd.streams[1].query);
    assert.equal(query.get('add_index'), '9');
    assert.equal(query.get('settle_index'), '0');
  } finally { await lnd.close(); }
});

test('a node with offers switched off is not followed, and is asked again only after a while', { timeout: 10000 }, async () => {
  const lnd = await startFakeLnd('0.22.0-beta');
  lnd.state.offers = false;
  const node = makeNode(42, lnd.url);
  try {
    for (let i = 0; i < 3; i++) {
      await callGetInfo(node);
      await settle();
    }
    assert.equal(lnd.streams.length, 0);
    assert.equal(lnd.state.offerProbes, 1, 'offers are asked about once');

    // Restarted with offers on: found once the answer is old enough to ask again.
    lnd.state.offers = true;
    const askedAt = LNDWSClient.offersOffSince?.get(42);
    assert.ok(askedAt, 'the answer is remembered');
    askedAt.at = Date.now() - (11 * 60 * 1000);
    await callGetInfo(node);
    await settle();
    assert.equal(lnd.state.offerProbes, 2);
    assert.equal(lnd.streams.length, 1);
  } finally { await lnd.close(); }
});

test('a node that cannot say whether offers are on is not followed, and is asked again on the next getinfo', { timeout: 10000 }, async () => {
  const lnd = await startFakeLnd('0.22.0-beta');
  lnd.state.offers = 'error';
  const node = makeNode(43, lnd.url);
  try {
    await callGetInfo(node);
    await settle();
    assert.equal(lnd.streams.length, 0);

    lnd.state.offers = true;
    await callGetInfo(node);
    await settle();
    assert.equal(lnd.streams.length, 1);
  } finally { await lnd.close(); }
});

for (const [held, nodeIndex] of [['offers', 44], ['invoices', 45]]) {
  test(`a node that is no longer watched by the time its ${held} answer arrives is not followed`, { timeout: 10000 }, async () => {
    const lnd = await startFakeLnd('0.22.0-beta');
    lnd.state.hold = held;
    const node = makeNode(nodeIndex, lnd.url);
    try {
      await callGetInfo(node);
      await settle();
      assert.equal(lnd.state.held.length, 1, 'the stream is still being prepared');

      LNDWSClient.disconnect(node);
      lnd.state.hold = '';
      lnd.state.held.shift()();
      await settle();
      assert.equal(lnd.streams.length, 0, 'no stream is opened for a node nobody watches');

      // The next browser on the node gets its stream as usual.
      await callGetInfo(node);
      await settle();
      assert.equal(openStreams(lnd), 1);
    } finally { await lnd.close(); }
  });
}
