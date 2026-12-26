import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test, { afterEach, beforeEach } from 'node:test';

import { getNewAddress, getUTXOs, onChainWithdraw } from '../../backend/controllers/cln/onchain.js';
import { Common } from '../../backend/utils/common.js';

const savedSelectedNode = Common.selectedNode;
beforeEach(() => {
  Common.selectedNode = { index: 1, lnNode: 'cln-node', lnImplementation: 'CLN', settings: { logLevel: 'ERROR' } };
});
afterEach(() => {
  Common.selectedNode = savedSelectedNode;
});

const startFakeCln = async (handler) => {
  const seen = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      seen.push({ method: req.method, path: req.url, body, rune: req.headers.rune });
      res.setHeader('Content-Type', 'application/json');
      handler(req, res, body);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, seen, close: () => new Promise((resolve) => server.close(resolve)) };
};

const buildRequest = (url, body = {}) => ({
  session: {
    selectedNode: {
      index: 1,
      lnNode: 'cln-node',
      lnImplementation: 'CLN',
      authentication: { options: { url: '', rejectUnauthorized: false, json: true, headers: { rune: 'test-rune' } } },
      settings: { lnServerUrl: url, logLevel: 'ERROR' }
    }
  },
  query: {},
  params: {},
  body
});

const run = (fn, req) => new Promise((resolve) => {
  const out = { statusCode: null, body: null };
  out.status = (code) => { out.statusCode = code; return out; };
  out.json = (payload) => { out.body = payload; resolve(out); return out; };
  fn(req, out, null);
});

test('getNewAddress forwards the body to /v1/newaddr and returns 200', async () => {
  const cln = await startFakeCln((req, res) => {
    res.end(JSON.stringify({ bech32: 'bcrt1qexampleaddress' }));
  });
  try {
    const res = await run(getNewAddress, buildRequest(cln.url, { addresstype: 'bech32' }));
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { bech32: 'bcrt1qexampleaddress' });
    assert.equal(cln.seen.length, 1);
    assert.equal(cln.seen[0].path, '/v1/newaddr');
    assert.deepEqual(cln.seen[0].body, { addresstype: 'bech32' });
    assert.equal(cln.seen[0].rune, 'test-rune');
  } finally {
    await cln.close();
  }
});

test('getNewAddress surfaces upstream errors and rejects missing sessions', async () => {
  const noSession = await run(getNewAddress, { session: {}, body: {} });
  assert.equal(noSession.statusCode, 401);

  const cln = await startFakeCln((req, res) => {
    res.statusCode = 500;
    res.end(JSON.stringify({ message: 'newaddr failed' }));
  });
  try {
    const res = await run(getNewAddress, buildRequest(cln.url));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'newaddr failed');
  } finally {
    await cln.close();
  }
});

test('onChainWithdraw forwards withdrawal parameters to /v1/withdraw and returns 201', async () => {
  const cln = await startFakeCln((req, res) => {
    res.end(JSON.stringify({ tx: '02000000', txid: 'a'.repeat(64) }));
  });
  try {
    const payload = { destination: 'bcrt1qdest', satoshi: 50000, feerate: 'normal' };
    const res = await run(onChainWithdraw, buildRequest(cln.url, payload));
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.txid, 'a'.repeat(64));
    assert.equal(cln.seen[0].path, '/v1/withdraw');
    assert.deepEqual(cln.seen[0].body, payload);
  } finally {
    await cln.close();
  }
});

test('onChainWithdraw surfaces upstream errors and rejects missing sessions', async () => {
  const noSession = await run(onChainWithdraw, { session: {}, body: {} });
  assert.equal(noSession.statusCode, 401);

  const cln = await startFakeCln((req, res) => {
    res.statusCode = 500;
    res.end(JSON.stringify({ message: 'insufficient funds' }));
  });
  try {
    const res = await run(onChainWithdraw, buildRequest(cln.url, { destination: 'bcrt1qdest', satoshi: 50000 }));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'insufficient funds');
  } finally {
    await cln.close();
  }
});

test('getUTXOs computes local/remote/inactive/pending channel balances and on-chain balances from /v1/listfunds', async () => {
  const cln = await startFakeCln((req, res) => {
    res.end(JSON.stringify({
      channels: [
        { state: 'CHANNELD_NORMAL', connected: true, our_amount_msat: 600000, amount_msat: 1000000 },
        { state: 'CHANNELD_NORMAL', connected: false, our_amount_msat: 250000, amount_msat: 500000 },
        { state: 'CHANNELD_AWAITING_LOCKIN', connected: true, our_amount_msat: 100000, amount_msat: 100000 },
        { state: 'DUALOPEND_AWAITING_LOCKIN', connected: true, our_amount_msat: 50000, amount_msat: 100000 },
        { state: 'CLOSINGD_COMPLETE', connected: false, our_amount_msat: 999000, amount_msat: 999000 }
      ],
      outputs: [
        { txid: '1'.repeat(64), output: 0, status: 'confirmed', amount_msat: 500000 },
        { txid: '2'.repeat(64), output: 1, status: 'unconfirmed', amount_msat: 100000 },
        { txid: '3'.repeat(64), output: 0, status: 'spent', amount_msat: 200000 }
      ]
    }));
  });
  try {
    const res = await run(getUTXOs, buildRequest(cln.url));
    assert.equal(res.statusCode, 200);
    assert.equal(cln.seen[0].path, '/v1/listfunds');
    assert.equal(res.body.utxos.length, 3);
    assert.deepEqual(res.body.localRemoteBalance, {
      localBalance: 600,
      remoteBalance: 400,
      inactiveBalance: 250,
      pendingBalance: 150
    });
    assert.deepEqual(res.body.balance, {
      totalBalance: 600,
      confBalance: 500,
      unconfBalance: 100
    });
  } finally {
    await cln.close();
  }
});

const onchainBalanceOf = async (outputs) => {
  const cln = await startFakeCln((req, res) => {
    res.end(JSON.stringify({ channels: [], outputs }));
  });
  try {
    const res = await run(getUTXOs, buildRequest(cln.url));
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.utxos.length, outputs.length);
    return res.body.balance;
  } finally {
    await cln.close();
  }
};

test('getUTXOs reports total as confirmed plus unconfirmed', async () => {
  assert.deepEqual(await onchainBalanceOf([
    { txid: '1'.repeat(64), output: 0, status: 'confirmed', reserved: false, amount_msat: 100000 },
    { txid: '2'.repeat(64), output: 0, status: 'unconfirmed', reserved: false, amount_msat: 20000 }
  ]), { totalBalance: 120, confBalance: 100, unconfBalance: 20 });
});

test('getUTXOs leaves reserved outputs out, so a pending spend does not count both its input and its change', async () => {
  // As listfunds on v26.12.1 lists a withdrawal of 1,000,000 sats while it is unconfirmed.
  assert.deepEqual(await onchainBalanceOf([
    { txid: '1'.repeat(64), output: 0, status: 'confirmed', reserved: true, reserved_to_block: 252, amount_msat: 6000000000 },
    { txid: '2'.repeat(64), output: 1, status: 'confirmed', reserved: false, amount_msat: 4000000000 },
    { txid: '3'.repeat(64), output: 1, status: 'unconfirmed', reserved: false, amount_msat: 4999846000 }
  ]), { totalBalance: 8999846, confBalance: 4000000, unconfBalance: 4999846 });

  assert.deepEqual(await onchainBalanceOf([
    { txid: '1'.repeat(64), output: 0, status: 'confirmed', reserved: true, reserved_to_block: 252, amount_msat: 10000000 },
    { txid: '2'.repeat(64), output: 1, status: 'unconfirmed', reserved: true, reserved_to_block: 252, amount_msat: 9000000 },
    { txid: '3'.repeat(64), output: 1, status: 'unconfirmed', reserved: false, amount_msat: 8000000 }
  ]), { totalBalance: 8000, confBalance: 0, unconfBalance: 8000 });
});

test('getUTXOs surfaces upstream errors and rejects missing sessions', async () => {
  const noSession = await run(getUTXOs, { session: {}, body: {} });
  assert.equal(noSession.statusCode, 401);

  const cln = await startFakeCln((req, res) => {
    res.statusCode = 500;
    res.end(JSON.stringify({ message: 'listfunds failed' }));
  });
  try {
    const res = await run(getUTXOs, buildRequest(cln.url));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'listfunds failed');
  } finally {
    await cln.close();
  }
});
