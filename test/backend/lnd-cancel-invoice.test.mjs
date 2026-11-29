import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';

import express from 'express';

import { cancelInvoice } from '../../backend/controllers/lnd/invoices.js';
import lndInvoicesRoutes from '../../backend/routes/lnd/invoices.js';
import { Common } from '../../backend/utils/common.js';

// The route guard's error path logs against the process-wide node when the session has none.
Common.selectedNode = { index: 1, lnNode: 'test-node', lnImplementation: 'LND', settings: { logLevel: 'ERROR' } };

const PAYMENT_HASH = '1f12a1174c1f0beae9ffa5bdeb4d96df7b3f9b35a27bb459acc2b29d8fdfd5e0';

// Answers every request with the given status and body, and keeps what it was sent.
const startFakeLnd = async (statusCode = 200, reply = {}) => {
  const seen = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      seen.push({ method: req.method, path: req.url, macaroon: req.headers['grpc-metadata-macaroon'], body: body });
      res.writeHead(statusCode, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(reply));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    seen,
    close: () => new Promise((resolve) => server.close(resolve))
  };
};

const buildRequest = (node, body) => ({
  session: {
    selectedNode: {
      index: 1,
      lnNode: 'test-node',
      lnImplementation: 'LND',
      authentication: { options: { url: '', rejectUnauthorized: false, json: true, headers: { 'Grpc-Metadata-macaroon': 'macaroon-test' } } },
      settings: { lnServerUrl: node.url, logLevel: 'ERROR' }
    }
  },
  body
});

const buildResponse = () => {
  const out = { statusCode: null, body: null };
  out.done = new Promise((resolve) => {
    out.status = (code) => { out.statusCode = code; return out; };
    out.json = (payload) => { out.body = payload; resolve(payload); return out; };
  });
  return out;
};

const cancel = async (lnd, body) => {
  const res = buildResponse();
  cancelInvoice(buildRequest(lnd, body), res, null);
  await res.done;
  return res;
};

test('cancelInvoice: asks LND to cancel the invoice with the payment hash, and says it is cancelled', async () => {
  const lnd = await startFakeLnd();
  try {
    const res = await cancel(lnd, { paymentHash: PAYMENT_HASH });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { r_hash: PAYMENT_HASH, state: 'CANCELED' });
    assert.equal(lnd.seen.length, 1);
    assert.equal(lnd.seen[0].method, 'POST');
    assert.equal(lnd.seen[0].path, '/v2/invoices/cancel');
    assert.equal(lnd.seen[0].macaroon, 'macaroon-test');
    // LND's REST API takes bytes as base64.
    assert.deepEqual(JSON.parse(lnd.seen[0].body), { payment_hash: Buffer.from(PAYMENT_HASH, 'hex').toString('base64') });
  } finally { await lnd.close(); }
});

test('cancelInvoice: takes a payment hash in upper case and with spaces around it', async () => {
  const lnd = await startFakeLnd();
  try {
    const res = await cancel(lnd, { paymentHash: '  ' + PAYMENT_HASH.toUpperCase() + ' ' });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { r_hash: PAYMENT_HASH, state: 'CANCELED' });
    assert.deepEqual(JSON.parse(lnd.seen[0].body), { payment_hash: Buffer.from(PAYMENT_HASH, 'hex').toString('base64') });
  } finally { await lnd.close(); }
});

for (const [name, body] of [
  ['no body', undefined],
  ['no payment hash', {}],
  ['a payment hash that is not a string', { paymentHash: [PAYMENT_HASH] }],
  ['a payment hash that is too short', { paymentHash: PAYMENT_HASH.slice(2) }],
  ['a payment hash that is too long', { paymentHash: PAYMENT_HASH + 'ab' }],
  ['a payment hash that is not hexadecimal', { paymentHash: 'z'.repeat(64) }]
]) {
  test('cancelInvoice: answers 400 without calling LND for ' + name, async () => {
    const lnd = await startFakeLnd();
    try {
      const res = await cancel(lnd, body);

      assert.equal(res.statusCode, 400);
      assert.equal(res.body.message, 'paymentHash must be 64 hexadecimal characters');
      assert.equal(lnd.seen.length, 0);
    } finally { await lnd.close(); }
  });
}

test('cancelInvoice: passes on why LND did not cancel the invoice', async () => {
  const lnd = await startFakeLnd(500, { code: 2, message: 'invoice already settled', details: [] });
  try {
    const res = await cancel(lnd, { paymentHash: PAYMENT_HASH });

    assert.equal(res.statusCode, 500);
    assert.match(JSON.stringify(res.body), /invoice already settled/);
    assert.ok(!JSON.stringify(res.body).includes('macaroon-test'));
  } finally { await lnd.close(); }
});

test('POST /api/lnd/invoices/cancel rejects a request without a session token', async () => {
  const app = express();
  app.use((req, res, next) => { req.session = {}; next(); });
  app.use('/api/lnd/invoices', lndInvoicesRoutes);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/lnd/invoices/cancel', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ paymentHash: PAYMENT_HASH })
    });
    assert.equal(res.status, 401);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
