import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test, { afterEach, beforeEach } from 'node:test';

import { feeRates, getAlias, getRoute, listChannels, listNodes } from '../../backend/controllers/cln/network.js';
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

const buildNode = (url, headers = { rune: 'test-rune' }) => ({
  index: 1,
  lnNode: 'cln-node',
  lnImplementation: 'CLN',
  authentication: headers ? { options: { url: '', rejectUnauthorized: false, json: true, headers } } : {},
  settings: { lnServerUrl: url, logLevel: 'ERROR' }
});

const buildRequest = (url, body = {}) => ({
  session: { selectedNode: buildNode(url) },
  query: {},
  params: {},
  body
});

const run = (fn, req) => new Promise((resolve) => {
  const out = { statusCode: null, body: null, headersSent: false };
  out.status = (code) => { out.statusCode = code; return out; };
  out.json = (payload) => { out.body = payload; resolve(out); return out; };
  fn(req, out, null);
});

test('getRoute resolves hop aliases and handles empty routes, send errors, and upstream failures', async () => {
  const noSession = await run(getRoute, { session: {}, body: {} });
  assert.equal(noSession.statusCode, 401);

  const hop1 = '02' + 'a'.repeat(64);
  const hop2 = '02' + 'b'.repeat(64);
  const cln = await startFakeCln((req, res, body) => {
    if (req.url === '/v1/getroute') {
      return res.end(JSON.stringify({ route: [{ id: hop1, channel: '1x1x0' }, { id: hop2, channel: '2x1x0' }] }));
    }
    if (req.url === '/v1/listnodes') {
      const aliases = { [hop1]: 'HopOne', [hop2]: 'HopTwo' };
      return res.end(JSON.stringify({ nodes: [{ nodeid: body.id, alias: aliases[body.id] }] }));
    }
    res.statusCode = 404;
    res.end('{}');
  });
  try {
    const res = await run(getRoute, buildRequest(cln.url, { id: hop2, amount_msat: 1000, riskfactor: 1 }));
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.route.length, 2);
    assert.equal(res.body.route[0].alias, 'HopOne');
    assert.equal(res.body.route[1].alias, 'HopTwo');
  } finally {
    await cln.close();
  }

  const errCln = await startFakeCln((req, res) => { res.statusCode = 500; res.end(JSON.stringify({ message: 'no route' })); });
  try {
    const res = await run(getRoute, buildRequest(errCln.url, { id: hop2 }));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'no route');
  } finally {
    await errCln.close();
  }
});

test('listChannels posts to /v1/listchannels and handles errors', async () => {
  const noSession = await run(listChannels, { session: {}, body: {} });
  assert.equal(noSession.statusCode, 401);

  const cln = await startFakeCln((req, res) => res.end(JSON.stringify({ channels: [{ short_channel_id: '100x1x0' }] })));
  try {
    const res = await run(listChannels, buildRequest(cln.url, { short_channel_id: '100x1x0' }));
    assert.equal(res.statusCode, 200);
    assert.equal(cln.seen[0].path, '/v1/listchannels');
    assert.deepEqual(cln.seen[0].body, { short_channel_id: '100x1x0' });
  } finally {
    await cln.close();
  }

  const errCln = await startFakeCln((req, res) => { res.statusCode = 500; res.end(JSON.stringify({ message: 'lookup failed' })); });
  try {
    const res = await run(listChannels, buildRequest(errCln.url));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'lookup failed');
  } finally {
    await errCln.close();
  }
});

test('feeRates posts to /v1/feerates and handles errors', async () => {
  const noSession = await run(feeRates, { session: {}, body: { style: 'perkb' } });
  assert.equal(noSession.statusCode, 401);

  const cln = await startFakeCln((req, res) => res.end(JSON.stringify({ perkb: { opening: 2500 } })));
  try {
    const res = await run(feeRates, buildRequest(cln.url, { style: 'perkb' }));
    assert.equal(res.statusCode, 200);
    assert.equal(cln.seen[0].path, '/v1/feerates');
    assert.deepEqual(cln.seen[0].body, { style: 'perkb' });
  } finally {
    await cln.close();
  }

  const errCln = await startFakeCln((req, res) => { res.statusCode = 500; res.end(JSON.stringify({ message: 'feerates failed' })); });
  try {
    const res = await run(feeRates, buildRequest(errCln.url, { style: 'perkb' }));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'feerates failed');
  } finally {
    await errCln.close();
  }
});

test('listNodes strips liquidity_ads before calling /v1/listnodes and filters option_will_fund when set', async () => {
  const noSession = await run(listNodes, { session: {}, body: {} });
  assert.equal(noSession.statusCode, 401);

  const nodes = [
    { nodeid: 'n1', alias: 'Plain' },
    { nodeid: 'n2', alias: 'Seller', option_will_fund: { lease_fee_base_msat: 1000 } }
  ];
  const cln = await startFakeCln((req, res) => res.end(JSON.stringify({ nodes })));
  try {
    const allRes = await run(listNodes, buildRequest(cln.url, {}));
    assert.equal(allRes.statusCode, 200);
    assert.equal(allRes.body.length, 2);

    const adsRes = await run(listNodes, buildRequest(cln.url, { liquidity_ads: true }));
    assert.equal(adsRes.statusCode, 200);
    assert.equal(adsRes.body.length, 1);
    assert.equal(adsRes.body[0].nodeid, 'n2');
    assert.equal('liquidity_ads' in cln.seen[1].body, false);
  } finally {
    await cln.close();
  }

  const errCln = await startFakeCln((req, res) => { res.statusCode = 500; res.end(JSON.stringify({ message: 'listnodes failed' })); });
  try {
    const res = await run(listNodes, buildRequest(errCln.url, {}));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'listnodes failed');
  } finally {
    await errCln.close();
  }
});

test('getAlias handles empty id, missing auth options, caching, missing alias fallback, and upstream errors', async () => {
  const peerCached = '03' + '1'.repeat(64);
  const peerNoOpts = '03' + '2'.repeat(64);
  const peerErr = '03' + '3'.repeat(64);

  const cln = await startFakeCln((req, res, body) => {
    if (body.id === peerErr) {
      res.statusCode = 500;
      return res.end(JSON.stringify({ message: 'boom' }));
    }
    res.end(JSON.stringify({ nodes: [{ nodeid: body.id, alias: 'CachedNode' }] }));
  });
  try {
    const node = buildNode(cln.url);

    const emptyPeer = await getAlias(node, { id: '' }, 'id');
    assert.equal(emptyPeer.alias, '');

    const noOptsPeer = await getAlias(buildNode(cln.url, null), { id: peerNoOpts }, 'id');
    assert.equal(noOptsPeer.alias, peerNoOpts.substring(0, 20));

    const firstLookup = await getAlias(node, { id: peerCached }, 'id');
    assert.equal(firstLookup.alias, 'CachedNode');
    assert.equal(cln.seen.length, 1);

    const secondLookup = await getAlias(node, { id: peerCached }, 'id');
    assert.equal(secondLookup.alias, 'CachedNode');
    assert.equal(cln.seen.length, 1, 'second lookup should be served from aliasCache');

    const errLookup = await getAlias(node, { id: peerErr }, 'id');
    assert.equal(errLookup.alias, peerErr.substring(0, 20));
  } finally {
    await cln.close();
  }
});
