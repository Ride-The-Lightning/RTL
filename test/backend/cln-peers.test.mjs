import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test, { afterEach, beforeEach } from 'node:test';

import { deletePeer, getPeers, postPeer } from '../../backend/controllers/cln/peers.js';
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
  const out = { statusCode: null, body: null, headersSent: false };
  out.status = (code) => { out.statusCode = code; return out; };
  out.json = (payload) => { out.body = payload; resolve(out); return out; };
  fn(req, out, null);
});

test('getPeers resolves peer aliases with bounded concurrency and handles empty or error responses', async () => {
  const noSession = await run(getPeers, { session: {}, body: {} });
  assert.equal(noSession.statusCode, 401);

  const peer1 = '02' + '1'.repeat(64);
  const peer2 = '02' + '2'.repeat(64);
  const cln = await startFakeCln((req, res, body) => {
    if (req.url === '/v1/listpeers') {
      return res.end(JSON.stringify({ peers: [{ id: peer1, connected: true }, { id: peer2, connected: false }] }));
    }
    if (req.url === '/v1/listnodes') {
      const aliases = { [peer1]: 'PeerOne' };
      const alias = aliases[body.id];
      return res.end(JSON.stringify({ nodes: alias ? [{ nodeid: body.id, alias }] : [] }));
    }
    res.statusCode = 404;
    res.end('{}');
  });
  try {
    const res = await run(getPeers, buildRequest(cln.url));
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.length, 2);
    assert.equal(res.body[0].alias, 'PeerOne');
    assert.equal(res.body[1].alias, peer2.substring(0, 20));
  } finally {
    await cln.close();
  }

  const emptyCln = await startFakeCln((req, res) => res.end(JSON.stringify({})));
  try {
    const res = await run(getPeers, buildRequest(emptyCln.url));
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, []);
  } finally {
    await emptyCln.close();
  }

  const errCln = await startFakeCln((req, res) => { res.statusCode = 500; res.end(JSON.stringify({ message: 'listpeers failed' })); });
  try {
    const res = await run(getPeers, buildRequest(errCln.url));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'listpeers failed');
  } finally {
    await errCln.close();
  }
});

test('getPeers answers with 500 if sending the response inside the concurrency callback throws', async () => {
  const cln = await startFakeCln((req, res) => res.end(JSON.stringify({ peers: [] })));
  try {
    const out = { statusCode: null, body: null, headersSent: false, sends: 0 };
    const done = new Promise((resolve) => {
      out.status = (code) => { out.statusCode = code; return out; };
      out.json = (payload) => {
        out.sends++;
        if (out.sends === 1) { throw new Error('send failed'); }
        out.body = payload;
        resolve(out);
        return out;
      };
    });
    getPeers(buildRequest(cln.url), out, null);
    await done;
    assert.equal(out.statusCode, 500);
    assert.equal(out.body.message, 'List Peers Error');
  } finally {
    await cln.close();
  }
});

test('postPeer connects, moves the new peer to the top, resolves aliases, and handles failures', async () => {
  const noSession = await run(postPeer, { session: {}, body: {} });
  assert.equal(noSession.statusCode, 401);

  const existingPeer = '02' + '3'.repeat(64);
  const newPeer = '02' + '4'.repeat(64);
  const cln = await startFakeCln((req, res, body) => {
    if (req.url === '/v1/connect') {
      return res.end(JSON.stringify({ id: newPeer }));
    }
    if (req.url === '/v1/listpeers') {
      return res.end(JSON.stringify({ peers: [{ id: existingPeer, connected: true }, { id: newPeer, connected: true }] }));
    }
    if (req.url === '/v1/listnodes') {
      const aliases = { [existingPeer]: 'Existing', [newPeer]: 'FreshPeer' };
      return res.end(JSON.stringify({ nodes: [{ nodeid: body.id, alias: aliases[body.id] }] }));
    }
    res.statusCode = 404;
    res.end('{}');
  });
  try {
    const res = await run(postPeer, buildRequest(cln.url, { id: newPeer, host: '127.0.0.1', port: 9735 }));
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.length, 2);
    assert.equal(res.body[0].id, newPeer);
    assert.equal(res.body[0].alias, 'FreshPeer');
    assert.equal(res.body[1].id, existingPeer);
    assert.equal(res.body[1].alias, 'Existing');
  } finally {
    await cln.close();
  }

  const listFailCln = await startFakeCln((req, res) => {
    if (req.url === '/v1/connect') { return res.end(JSON.stringify({ id: newPeer })); }
    res.statusCode = 500;
    res.end(JSON.stringify({ message: 'listpeers failed' }));
  });
  try {
    const res = await run(postPeer, buildRequest(listFailCln.url, { id: newPeer }));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'listpeers failed');
  } finally {
    await listFailCln.close();
  }

  const connectFailCln = await startFakeCln((req, res) => {
    res.statusCode = 500;
    res.end(JSON.stringify({ message: 'connect failed' }));
  });
  try {
    const res = await run(postPeer, buildRequest(connectFailCln.url, { id: newPeer }));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'connect failed');
  } finally {
    await connectFailCln.close();
  }
});

test('deletePeer posts to /v1/disconnect, returns 204, and handles errors', async () => {
  const noSession = await run(deletePeer, { session: {}, body: {} });
  assert.equal(noSession.statusCode, 401);

  const cln = await startFakeCln((req, res) => res.end(JSON.stringify({})));
  try {
    const payload = { id: '02' + '5'.repeat(64), force: true };
    const res = await run(deletePeer, buildRequest(cln.url, payload));
    assert.equal(res.statusCode, 204);
    assert.deepEqual(res.body, {});
    assert.equal(cln.seen[0].path, '/v1/disconnect');
    assert.deepEqual(cln.seen[0].body, payload);
  } finally {
    await cln.close();
  }

  const errCln = await startFakeCln((req, res) => { res.statusCode = 500; res.end(JSON.stringify({ message: 'disconnect failed' })); });
  try {
    const res = await run(deletePeer, buildRequest(errCln.url, { id: '02' + '5'.repeat(64) }));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'disconnect failed');
  } finally {
    await errCln.close();
  }
});
