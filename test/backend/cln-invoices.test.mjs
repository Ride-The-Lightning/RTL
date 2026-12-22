import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test, { afterEach, beforeEach } from 'node:test';

import { addInvoice, deleteExpiredInvoice, listInvoices } from '../../backend/controllers/cln/invoices.js';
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

test('deleteExpiredInvoice posts to /v1/autoclean-once and formats cleaned/uncleaned counts', async () => {
  const noSession = await run(deleteExpiredInvoice, { session: {}, body: {} });
  assert.equal(noSession.statusCode, 401);

  const cln = await startFakeCln((req, res) => {
    res.end(JSON.stringify({ autoclean: { expiredinvoices: { cleaned: 4, uncleaned: 1 } } }));
  });
  try {
    const payload = { subsystem: 'expiredinvoices', age: 86400 };
    const res = await run(deleteExpiredInvoice, buildRequest(cln.url, payload));
    assert.equal(res.statusCode, 201);
    assert.deepEqual(res.body, { status: 'Cleaned Invoices: 4, Uncleaned Invoices: 1' });
    assert.equal(cln.seen[0].path, '/v1/autoclean-once');
    assert.deepEqual(cln.seen[0].body, payload);
  } finally {
    await cln.close();
  }

  const errCln = await startFakeCln((req, res) => {
    res.statusCode = 500;
    res.end(JSON.stringify({ message: 'autoclean failed' }));
  });
  try {
    const res = await run(deleteExpiredInvoice, buildRequest(errCln.url));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'autoclean failed');
  } finally {
    await errCln.close();
  }
});

test('listInvoices posts to /v1/listinvoices and handles errors', async () => {
  const noSession = await run(listInvoices, { session: {}, body: {} });
  assert.equal(noSession.statusCode, 401);

  const cln = await startFakeCln((req, res) => {
    res.end(JSON.stringify({ invoices: [{ label: 'inv-1', status: 'paid' }] }));
  });
  try {
    const res = await run(listInvoices, buildRequest(cln.url, { label: 'inv-1' }));
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { invoices: [{ label: 'inv-1', status: 'paid' }] });
    assert.equal(cln.seen[0].path, '/v1/listinvoices');
    assert.deepEqual(cln.seen[0].body, { label: 'inv-1' });
  } finally {
    await cln.close();
  }

  const errCln = await startFakeCln((req, res) => {
    res.statusCode = 500;
    res.end(JSON.stringify({ message: 'listinvoices failed' }));
  });
  try {
    const res = await run(listInvoices, buildRequest(errCln.url));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'listinvoices failed');
  } finally {
    await errCln.close();
  }
});

test('addInvoice posts to /v1/invoice and returns 201', async () => {
  const noSession = await run(addInvoice, { session: {}, body: {} });
  assert.equal(noSession.statusCode, 401);

  const cln = await startFakeCln((req, res) => {
    res.end(JSON.stringify({ bolt11: 'lnbcrt100n1...', payment_hash: 'a'.repeat(64) }));
  });
  try {
    const payload = { amount_msat: 10000, label: 'coffee', description: 'espresso' };
    const res = await run(addInvoice, buildRequest(cln.url, payload));
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.bolt11, 'lnbcrt100n1...');
    assert.equal(cln.seen[0].path, '/v1/invoice');
    assert.deepEqual(cln.seen[0].body, payload);
  } finally {
    await cln.close();
  }

  const errCln = await startFakeCln((req, res) => {
    res.statusCode = 500;
    res.end(JSON.stringify({ message: 'invoice failed' }));
  });
  try {
    const res = await run(addInvoice, buildRequest(errCln.url));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'invoice failed');
  } finally {
    await errCln.close();
  }
});
