import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { afterEach, beforeEach } from 'node:test';

import {
  createOffer,
  deleteOfferBookmark,
  disableOffer,
  fetchOfferInvoice,
  listOfferBookmarks,
  listOffers
} from '../../backend/controllers/cln/offers.js';
import { Common } from '../../backend/utils/common.js';
import { Database } from '../../backend/utils/database.js';
import { CollectionsEnum } from '../../backend/models/database.model.js';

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

const buildRequest = (url, body = {}, index = 1) => ({
  session: {
    id: 'offer-test-session',
    selectedNode: {
      index,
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

test('listOfferBookmarks and deleteOfferBookmark read and remove CLN offer bookmarks in the database', async () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'rtl-cln-offers-'));
  const origDbDir = Database.dbDirectory;
  const nodeIndex = 71;
  Database.dbDirectory = tempDir;
  const req = buildRequest('http://127.0.0.1:1', {}, nodeIndex);
  try {
    Database.loadDatabase(req.session);
    await Database.update(req.session.selectedNode, CollectionsEnum.OFFERS, { bolt12: 'lno1testoffer', amountMSat: 1000, title: 'Tip' }, 'bolt12', 'lno1testoffer');

    const listed = await run(listOfferBookmarks, req);
    assert.equal(listed.statusCode, 200);
    assert.equal(listed.body.length, 1);
    assert.equal(listed.body[0].bolt12, 'lno1testoffer');

    const deleted = await run(deleteOfferBookmark, buildRequest('http://127.0.0.1:1', { offer_str: 'lno1testoffer' }, nodeIndex));
    assert.equal(deleted.statusCode, 204);
    assert.equal(deleted.body, 'lno1testoffer');

    const missing = await run(deleteOfferBookmark, buildRequest('http://127.0.0.1:1', { offer_str: 'lno1missing' }, nodeIndex));
    assert.equal(missing.statusCode, 500);
    assert.equal(missing.body.message, 'Offer Bookmark Delete Error');

    const noNode = await run(listOfferBookmarks, { session: {}, body: {} });
    assert.equal(noNode.statusCode, 500);
    assert.equal(noNode.body.message, 'Offer Bookmarks Error');
  } finally {
    Database.unloadDatabase(nodeIndex, req.session.id);
    Database.dbDirectory = origDbDir;
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('listOffers posts to /v1/listoffers and handles errors', async () => {
  const noSession = await run(listOffers, { session: {}, body: {} });
  assert.equal(noSession.statusCode, 401);

  const cln = await startFakeCln((req, res) => res.end(JSON.stringify({ offers: [{ offer_id: 'o1', bolt12: 'lno1...' }] })));
  try {
    const res = await run(listOffers, buildRequest(cln.url));
    assert.equal(res.statusCode, 200);
    assert.equal(cln.seen[0].path, '/v1/listoffers');
    assert.equal(res.body.offers.length, 1);
  } finally {
    await cln.close();
  }

  const errCln = await startFakeCln((req, res) => { res.statusCode = 500; res.end(JSON.stringify({ message: 'listoffers failed' })); });
  try {
    const res = await run(listOffers, buildRequest(errCln.url));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'listoffers failed');
  } finally {
    await errCln.close();
  }
});

test('createOffer posts to /v1/offer and returns 201', async () => {
  const noSession = await run(createOffer, { session: {}, body: {} });
  assert.equal(noSession.statusCode, 401);

  const cln = await startFakeCln((req, res) => res.end(JSON.stringify({ offer_id: 'o2', bolt12: 'lno1created' })));
  try {
    const payload = { amount: 'any', description: 'donations' };
    const res = await run(createOffer, buildRequest(cln.url, payload));
    assert.equal(res.statusCode, 201);
    assert.equal(cln.seen[0].path, '/v1/offer');
    assert.deepEqual(cln.seen[0].body, payload);
  } finally {
    await cln.close();
  }

  const errCln = await startFakeCln((req, res) => { res.statusCode = 500; res.end(JSON.stringify({ message: 'offer failed' })); });
  try {
    const res = await run(createOffer, buildRequest(errCln.url));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'offer failed');
  } finally {
    await errCln.close();
  }
});

test('fetchOfferInvoice posts to /v1/fetchinvoice and returns 201', async () => {
  const noSession = await run(fetchOfferInvoice, { session: {}, body: {} });
  assert.equal(noSession.statusCode, 401);

  const cln = await startFakeCln((req, res) => res.end(JSON.stringify({ invoice: 'lni1...' })));
  try {
    const payload = { offer: 'lno1created', amount_msat: 5000 };
    const res = await run(fetchOfferInvoice, buildRequest(cln.url, payload));
    assert.equal(res.statusCode, 201);
    assert.equal(cln.seen[0].path, '/v1/fetchinvoice');
    assert.deepEqual(cln.seen[0].body, payload);
  } finally {
    await cln.close();
  }

  const errCln = await startFakeCln((req, res) => { res.statusCode = 500; res.end(JSON.stringify({ message: 'fetchinvoice failed' })); });
  try {
    const res = await run(fetchOfferInvoice, buildRequest(errCln.url));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'fetchinvoice failed');
  } finally {
    await errCln.close();
  }
});

test('disableOffer posts to /v1/disableoffer and returns 202', async () => {
  const noSession = await run(disableOffer, { session: {}, body: {} });
  assert.equal(noSession.statusCode, 401);

  const cln = await startFakeCln((req, res) => res.end(JSON.stringify({ offer_id: 'o2', active: false })));
  try {
    const payload = { offer_id: 'o2' };
    const res = await run(disableOffer, buildRequest(cln.url, payload));
    assert.equal(res.statusCode, 202);
    assert.equal(cln.seen[0].path, '/v1/disableoffer');
    assert.deepEqual(cln.seen[0].body, payload);
  } finally {
    await cln.close();
  }

  const errCln = await startFakeCln((req, res) => { res.statusCode = 500; res.end(JSON.stringify({ message: 'disableoffer failed' })); });
  try {
    const res = await run(disableOffer, buildRequest(errCln.url));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'disableoffer failed');
  } finally {
    await errCln.close();
  }
});
