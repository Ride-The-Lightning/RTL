import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test, { afterEach, beforeEach } from 'node:test';

import { getBlockchainBalance } from '../../backend/controllers/lnd/balance.js';
import { getFees } from '../../backend/controllers/lnd/fees.js';
import { signMessage, verifyMessage } from '../../backend/controllers/lnd/message.js';
import { forwardingHistory, getAllForwardingEvents } from '../../backend/controllers/lnd/switch.js';
import { getTransactions, postTransactions } from '../../backend/controllers/lnd/transactions.js';
import { Common } from '../../backend/utils/common.js';

const savedSelectedNode = Common.selectedNode;
beforeEach(() => {
  Common.selectedNode = { index: 1, lnNode: 'lnd-node', lnImplementation: 'LND', settings: { logLevel: 'ERROR' } };
});
afterEach(() => {
  Common.selectedNode = savedSelectedNode;
});

const startFakeLnd = async (handler) => {
  const seen = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      let body = {};
      try { body = raw ? JSON.parse(raw) : {}; } catch { body = raw; }
      seen.push({ method: req.method, path: req.url, body, macaroon: req.headers['grpc-metadata-macaroon'] });
      res.setHeader('Content-Type', 'application/json');
      handler(req, res, body);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, seen, close: () => new Promise((resolve) => server.close(resolve)) };
};

const buildRequest = (url, body = {}, query = {}) => ({
  session: {
    selectedNode: {
      index: 1,
      lnNode: 'lnd-node',
      lnImplementation: 'LND',
      authentication: {
        options: {
          url: '',
          rejectUnauthorized: false,
          json: true,
          headers: { 'Grpc-Metadata-macaroon': 'deadbeef' }
        }
      },
      settings: { lnServerUrl: url, logLevel: 'ERROR' }
    }
  },
  query,
  params: {},
  body
});

const run = (fn, req) => new Promise((resolve) => {
  const out = { statusCode: null, body: null };
  out.status = (code) => { out.statusCode = code; return out; };
  out.json = (payload) => { out.body = payload; resolve(out); return out; };
  fn(req, out, null);
});

test('getBlockchainBalance defaults missing balance fields to 0 and handles errors', async () => {
  const noSession = await run(getBlockchainBalance, { session: {}, query: {}, params: {} });
  assert.equal(noSession.statusCode, 401);

  const lnd = await startFakeLnd((req, res) => res.end(JSON.stringify({ confirmed_balance: '12345' })));
  try {
    const res = await run(getBlockchainBalance, buildRequest(lnd.url));
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.total_balance, 0);
    assert.equal(res.body.confirmed_balance, '12345');
    assert.equal(res.body.unconfirmed_balance, 0);
    assert.equal(lnd.seen[0].path, '/v1/balance/blockchain');
  } finally {
    await lnd.close();
  }

  const errLnd = await startFakeLnd((req, res) => { res.statusCode = 500; res.end(JSON.stringify({ message: 'wallet locked' })); });
  try {
    const res = await run(getBlockchainBalance, buildRequest(errLnd.url));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'wallet locked');
  } finally {
    await errLnd.close();
  }
});

test('getTransactions and postTransactions call /v1/transactions and map sendAll', async () => {
  const noSessionGet = await run(getTransactions, { session: {}, body: {} });
  assert.equal(noSessionGet.statusCode, 401);
  const noSessionPost = await run(postTransactions, { session: {}, body: {} });
  assert.equal(noSessionPost.statusCode, 401);

  const lnd = await startFakeLnd((req, res) => {
    if (req.method === 'GET') {
      return res.end(JSON.stringify({ transactions: [{ tx_hash: 'a'.repeat(64), amount: '1000' }] }));
    }
    res.end(JSON.stringify({ txid: 'b'.repeat(64) }));
  });
  try {
    const listRes = await run(getTransactions, buildRequest(lnd.url));
    assert.equal(listRes.statusCode, 200);
    assert.equal(listRes.body.length, 1);
    assert.equal(listRes.body[0].tx_hash, 'a'.repeat(64));

    const sendRes = await run(postTransactions, buildRequest(lnd.url, { amount: 5000, address: 'bcrt1qdest', fees: 5, blocks: 6, sendAll: true }));
    assert.equal(sendRes.statusCode, 201);
    assert.equal(sendRes.body.txid, 'b'.repeat(64));
    assert.deepEqual(lnd.seen[1].body, {
      amount: 5000,
      addr: 'bcrt1qdest',
      sat_per_vbyte: 5,
      target_conf: 6,
      send_all: true
    });
  } finally {
    await lnd.close();
  }

  const errLnd = await startFakeLnd((req, res) => { res.statusCode = 500; res.end(JSON.stringify({ message: 'tx failed' })); });
  try {
    const r1 = await run(getTransactions, buildRequest(errLnd.url));
    assert.equal(r1.statusCode, 500);
    const r2 = await run(postTransactions, buildRequest(errLnd.url, { address: 'bcrt1qdest' }));
    assert.equal(r2.statusCode, 500);
  } finally {
    await errLnd.close();
  }
});

test('signMessage and verifyMessage base64-encode the message before calling LND', async () => {
  const noSessionSign = await run(signMessage, { session: {}, body: { message: 'hi' } });
  assert.equal(noSessionSign.statusCode, 401);
  const noSessionVerify = await run(verifyMessage, { session: {}, body: { message: 'hi', signature: 'sig' } });
  assert.equal(noSessionVerify.statusCode, 401);

  const lnd = await startFakeLnd((req, res) => {
    if (req.url === '/v1/signmessage') { return res.end(JSON.stringify({ signature: 'zbase-sig' })); }
    res.end(JSON.stringify({ valid: true, pubkey: '02' + 'a'.repeat(64) }));
  });
  try {
    const signRes = await run(signMessage, buildRequest(lnd.url, { message: 'hello lightning' }));
    assert.equal(signRes.statusCode, 201);
    assert.equal(signRes.body.signature, 'zbase-sig');
    assert.deepEqual(lnd.seen[0].body, { msg: Buffer.from('hello lightning').toString('base64') });

    const verifyRes = await run(verifyMessage, buildRequest(lnd.url, { message: 'hello lightning', signature: 'zbase-sig' }));
    assert.equal(verifyRes.statusCode, 201);
    assert.equal(verifyRes.body.valid, true);
    assert.deepEqual(lnd.seen[1].body, { msg: Buffer.from('hello lightning').toString('base64'), signature: 'zbase-sig' });
  } finally {
    await lnd.close();
  }

  const errLnd = await startFakeLnd((req, res) => { res.statusCode = 500; res.end(JSON.stringify({ message: 'sign failed' })); });
  try {
    assert.equal((await run(signMessage, buildRequest(errLnd.url, { message: 'hi' }))).statusCode, 500);
    assert.equal((await run(verifyMessage, buildRequest(errLnd.url, { message: 'hi', signature: 's' }))).statusCode, 500);
  } finally {
    await errLnd.close();
  }
});

test('forwardingHistory paginates /v1/switch across multiple pages of 100 events', async () => {
  const page1 = Array.from({ length: 100 }, (_, i) => ({ timestamp: 1700000000 + i, fee_msat: '1000' }));
  const page2 = Array.from({ length: 5 }, (_, i) => ({ timestamp: 1700000100 + i, fee_msat: '2000' }));
  const lnd = await startFakeLnd((req, res, body) => {
    if (body.index_offset === 0) {
      return res.end(JSON.stringify({ forwarding_events: page1, last_offset_index: 100 }));
    }
    res.end(JSON.stringify({ forwarding_events: page2, last_offset_index: 105 }));
  });
  try {
    const res = await run(forwardingHistory, buildRequest(lnd.url, { start_time: 1699999999, end_time: 1700009999 }));
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.forwarding_events.length, 105);
    assert.equal(res.body.last_offset_index, 105);
    assert.equal(lnd.seen.length, 2);
    assert.equal(lnd.seen[0].body.index_offset, 0);
    assert.equal(lnd.seen[1].body.index_offset, 100);
  } finally {
    await lnd.close();
  }
});

test('getAllForwardingEvents returns 401 when session has no node and reports upstream errors', async () => {
  const expired = await new Promise((resolve) => {
    getAllForwardingEvents({ session: {} }, 0, 0, 0, 'switch', resolve);
  });
  assert.equal(expired.statusCode, 401);

  const errLnd = await startFakeLnd((req, res) => { res.statusCode = 500; res.end(JSON.stringify({ message: 'switch failed' })); });
  try {
    const failed = await new Promise((resolve) => {
      getAllForwardingEvents(buildRequest(errLnd.url), 1, 2, 0, 'switch', resolve);
    });
    assert.equal(failed.statusCode, 500);
    assert.equal(failed.message, 'switch failed');
  } finally {
    await errLnd.close();
  }
});

test('getFees aggregates daily, weekly, and monthly forwarding fee sums from /v1/fees and /v1/switch', async () => {
  const noSession = await run(getFees, { session: {}, body: {} });
  assert.equal(noSession.statusCode, 401);

  const now = Math.round(Date.now() / 1000);
  const events = [
    { timestamp: now - 3600, fee_msat: '1500' }, // within day, week, month
    { timestamp: now - 3 * 86400, fee_msat: '2500' }, // within week, month
    { timestamp: now - 10 * 86400, fee_msat: '4000' } // older than week (still counted in monthly_sum)
  ];
  const lnd = await startFakeLnd((req, res) => {
    if (req.url === '/v1/fees') {
      return res.end(JSON.stringify({ channel_fees: [{ chan_id: '1', fee_rate: '100' }] }));
    }
    if (req.url === '/v1/switch') {
      return res.end(JSON.stringify({ forwarding_events: events, last_offset_index: 3 }));
    }
    res.statusCode = 404;
    res.end('{}');
  });
  try {
    const res = await run(getFees, buildRequest(lnd.url));
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.daily_tx_count, 1);
    assert.equal(res.body.weekly_tx_count, 2);
    assert.equal(res.body.monthly_tx_count, 3);
    assert.equal(res.body.day_fee_sum, '1.50');
    assert.equal(res.body.week_fee_sum, '4.00');
    assert.equal(res.body.month_fee_sum, '8.00');
  } finally {
    await lnd.close();
  }

  const errLnd = await startFakeLnd((req, res) => { res.statusCode = 500; res.end(JSON.stringify({ message: 'fees failed' })); });
  try {
    const res = await run(getFees, buildRequest(errLnd.url));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'fees failed');
  } finally {
    await errLnd.close();
  }
});
