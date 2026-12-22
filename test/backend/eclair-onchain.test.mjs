import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test, { afterEach, beforeEach } from 'node:test';

import {
  arrangeBalances,
  getBalance,
  getNewAddress,
  getTransactions,
  sendFunds
} from '../../backend/controllers/eclair/onchain.js';
import { Common } from '../../backend/utils/common.js';

const savedSelectedNode = Common.selectedNode;
beforeEach(() => {
  Common.selectedNode = { index: 1, lnNode: 'eclair-node', lnImplementation: 'ECL', settings: { logLevel: 'ERROR' } };
});
afterEach(() => {
  Common.selectedNode = savedSelectedNode;
});

const startFakeEclair = async (handler) => {
  const seen = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      const form = Object.fromEntries(new URLSearchParams(raw));
      seen.push({ method: req.method, path: req.url, form, auth: req.headers.authorization });
      res.setHeader('Content-Type', 'application/json');
      handler(req, res, form);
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
      lnNode: 'eclair-node',
      lnImplementation: 'ECL',
      authentication: {
        options: {
          url: '',
          rejectUnauthorized: false,
          json: true,
          headers: { authorization: 'Basic ' + Buffer.from(':pw').toString('base64') }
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

test('arrangeBalances defaults missing balances to 0 and computes totals', () => {
  const filled = arrangeBalances({ confirmed: 2000, unconfirmed: 500, btc_confirmed: 0.00002, btc_unconfirmed: 0.000005 });
  assert.equal(filled.total, 2500);
  assert.ok(Math.abs(filled.btc_total - 0.000025) < 1e-12);

  const empty = arrangeBalances({ btc_confirmed: 0, btc_unconfirmed: 0 });
  assert.equal(empty.confirmed, 0);
  assert.equal(empty.unconfirmed, 0);
  assert.equal(empty.total, 0);
  assert.equal(empty.btc_total, 0);
});

test('getNewAddress posts to /getnewaddress and handles errors', async () => {
  const noSession = await run(getNewAddress, { session: {}, body: {}, query: {} });
  assert.equal(noSession.statusCode, 401);

  const ecl = await startFakeEclair((req, res) => res.end(JSON.stringify('bcrt1qeclairaddr')));
  try {
    const res = await run(getNewAddress, buildRequest(ecl.url));
    assert.equal(res.statusCode, 200);
    assert.equal(res.body, 'bcrt1qeclairaddr');
    assert.equal(ecl.seen[0].path, '/getnewaddress');
  } finally {
    await ecl.close();
  }

  const errEcl = await startFakeEclair((req, res) => { res.statusCode = 500; res.end(JSON.stringify({ error: 'addr failed' })); });
  try {
    const res = await run(getNewAddress, buildRequest(errEcl.url));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.error, 'addr failed');
  } finally {
    await errEcl.close();
  }
});

test('getBalance posts to /onchainbalance, arranges totals, and handles errors', async () => {
  const noSession = await run(getBalance, { session: {}, body: {}, query: {} });
  assert.equal(noSession.statusCode, 401);

  const ecl = await startFakeEclair((req, res) => res.end(JSON.stringify({ confirmed: 10000, unconfirmed: 2500, btc_confirmed: 0.0001, btc_unconfirmed: 0.000025 })));
  try {
    const res = await run(getBalance, buildRequest(ecl.url));
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.total, 12500);
    assert.equal(ecl.seen[0].path, '/onchainbalance');
  } finally {
    await ecl.close();
  }

  const errEcl = await startFakeEclair((req, res) => { res.statusCode = 500; res.end(JSON.stringify({ error: 'balance failed' })); });
  try {
    const res = await run(getBalance, buildRequest(errEcl.url));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.error, 'balance failed');
  } finally {
    await errEcl.close();
  }
});

test('getTransactions posts count and skip to /onchaintransactions and handles errors', async () => {
  const noSession = await run(getTransactions, { session: {}, body: {}, query: {} });
  assert.equal(noSession.statusCode, 401);

  const ecl = await startFakeEclair((req, res) => res.end(JSON.stringify([{ txid: 'a'.repeat(64), amount: 5000 }])));
  try {
    const res = await run(getTransactions, buildRequest(ecl.url, {}, { count: '25', skip: '5' }));
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.length, 1);
    assert.equal(ecl.seen[0].path, '/onchaintransactions');
    assert.deepEqual(ecl.seen[0].form, { count: '25', skip: '5' });
  } finally {
    await ecl.close();
  }

  const errEcl = await startFakeEclair((req, res) => { res.statusCode = 500; res.end(JSON.stringify({ error: 'txs failed' })); });
  try {
    const res = await run(getTransactions, buildRequest(errEcl.url, {}, { count: '10', skip: '0' }));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.error, 'txs failed');
  } finally {
    await errEcl.close();
  }
});

test('sendFunds maps address/amount/blocks onto /sendonchain form fields and returns 201', async () => {
  const noSession = await run(sendFunds, { session: {}, body: { address: 'a', amount: 1, blocks: 6 }, query: {} });
  assert.equal(noSession.statusCode, 401);

  const ecl = await startFakeEclair((req, res) => res.end(JSON.stringify('b'.repeat(64))));
  try {
    const res = await run(sendFunds, buildRequest(ecl.url, { address: 'bcrt1qdest', amount: 42000, blocks: 3 }));
    assert.equal(res.statusCode, 201);
    assert.equal(res.body, 'b'.repeat(64));
    assert.equal(ecl.seen[0].path, '/sendonchain');
    assert.deepEqual(ecl.seen[0].form, {
      address: 'bcrt1qdest',
      amountSatoshis: '42000',
      confirmationTarget: '3'
    });
  } finally {
    await ecl.close();
  }

  const errEcl = await startFakeEclair((req, res) => { res.statusCode = 500; res.end(JSON.stringify({ error: 'send failed' })); });
  try {
    const res = await run(sendFunds, buildRequest(errEcl.url, { address: 'bcrt1qdest', amount: 42000, blocks: 3 }));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.error, 'send failed');
  } finally {
    await errEcl.close();
  }
});
