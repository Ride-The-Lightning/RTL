import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test, { afterEach, beforeEach } from 'node:test';

import {
  closeChannel,
  funderUpdatePolicy,
  listForwards,
  listPeerChannels,
  openChannel,
  setChannelFee
} from '../../backend/controllers/cln/channels.js';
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
  body,
  setTimeoutCalls: [],
  setTimeout(ms) { this.setTimeoutCalls.push(ms); }
});

const run = (fn, req) => new Promise((resolve) => {
  const out = { statusCode: null, body: null };
  out.status = (code) => { out.statusCode = code; return out; };
  out.json = (payload) => { out.body = payload; resolve(out); return out; };
  fn(req, out, null);
});

test('listPeerChannels computes balancedness, mirrors peer_connected to connected, and resolves aliases', async () => {
  const peerA = '02' + 'a'.repeat(64);
  const peerB = '02' + 'b'.repeat(64);
  const peerC = '02' + 'c'.repeat(64);
  const cln = await startFakeCln((req, res, body) => {
    if (req.url === '/v1/listpeerchannels') {
      return res.end(JSON.stringify({
        channels: [
          { peer_id: peerA, total_msat: 1000, to_us_msat: 500, peer_connected: true },
          { peer_id: peerB, total_msat: 0, to_us_msat: 0, peer_connected: false },
          { peer_id: peerC, total_msat: 1000, to_us_msat: 250 }
        ]
      }));
    }
    if (req.url === '/v1/listnodes') {
      const aliases = { [peerA]: 'Alice', [peerB]: 'Bob' };
      const alias = aliases[body.id];
      return res.end(JSON.stringify({ nodes: alias ? [{ nodeid: body.id, alias }] : [] }));
    }
    res.statusCode = 404;
    res.end('{}');
  });
  try {
    const res = await run(listPeerChannels, buildRequest(cln.url));
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.length, 3);

    assert.equal(res.body[0].to_them_msat, 500);
    assert.equal(res.body[0].balancedness, '1.000');
    assert.equal(res.body[0].connected, true);
    assert.equal(res.body[0].alias, 'Alice');

    assert.equal(res.body[1].to_them_msat, 0);
    assert.equal(res.body[1].balancedness, 1);
    assert.equal(res.body[1].connected, false);
    assert.equal(res.body[1].alias, 'Bob');

    assert.equal(res.body[2].to_them_msat, 750);
    assert.equal(res.body[2].balancedness, '0.500');
    assert.equal(res.body[2].connected, false);
    assert.equal(res.body[2].alias, peerC.substring(0, 20));
  } finally {
    await cln.close();
  }
});

test('listPeerChannels returns empty array when node has no channels and handles errors', async () => {
  const noSession = await run(listPeerChannels, { session: {}, body: {} });
  assert.equal(noSession.statusCode, 401);

  const emptyCln = await startFakeCln((req, res) => res.end(JSON.stringify({ channels: [] })));
  try {
    const res = await run(listPeerChannels, buildRequest(emptyCln.url));
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, []);
  } finally {
    await emptyCln.close();
  }

  const errCln = await startFakeCln((req, res) => {
    res.statusCode = 500;
    res.end(JSON.stringify({ message: 'listpeerchannels failed' }));
  });
  try {
    const res = await run(listPeerChannels, buildRequest(errCln.url));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'listpeerchannels failed');
  } finally {
    await errCln.close();
  }
});

test('openChannel posts to /v1/fundchannel and handles errors', async () => {
  const noSession = await run(openChannel, { session: {}, body: {} });
  assert.equal(noSession.statusCode, 401);

  const cln = await startFakeCln((req, res) => {
    res.end(JSON.stringify({ txid: 'f'.repeat(64), channel_id: 'c'.repeat(64) }));
  });
  try {
    const payload = { id: '02' + '1'.repeat(64), amount: 100000, announce: true };
    const res = await run(openChannel, buildRequest(cln.url, payload));
    assert.equal(res.statusCode, 201);
    assert.equal(cln.seen[0].path, '/v1/fundchannel');
    assert.deepEqual(cln.seen[0].body, payload);
  } finally {
    await cln.close();
  }

  const errCln = await startFakeCln((req, res) => {
    res.statusCode = 500;
    res.end(JSON.stringify({ message: 'fundchannel failed' }));
  });
  try {
    const res = await run(openChannel, buildRequest(errCln.url));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'fundchannel failed');
  } finally {
    await errCln.close();
  }
});

test('setChannelFee posts to /v1/setchannel and handles errors', async () => {
  const noSession = await run(setChannelFee, { session: {}, body: {} });
  assert.equal(noSession.statusCode, 401);

  const cln = await startFakeCln((req, res) => {
    res.end(JSON.stringify({ channels: [{ channel_id: '1'.repeat(64) }] }));
  });
  try {
    const payload = { id: 'all', feebase: 1000, feeppm: 500 };
    const res = await run(setChannelFee, buildRequest(cln.url, payload));
    assert.equal(res.statusCode, 201);
    assert.equal(cln.seen[0].path, '/v1/setchannel');
    assert.deepEqual(cln.seen[0].body, payload);
  } finally {
    await cln.close();
  }

  const errCln = await startFakeCln((req, res) => {
    res.statusCode = 500;
    res.end(JSON.stringify({ message: 'setchannel failed' }));
  });
  try {
    const res = await run(setChannelFee, buildRequest(errCln.url));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'setchannel failed');
  } finally {
    await errCln.close();
  }
});

test('closeChannel raises the request timeout, posts to /v1/close, and returns 204', async () => {
  const noSessionReq = { session: {}, body: {}, setTimeout() {} };
  const noSession = await run(closeChannel, noSessionReq);
  assert.equal(noSession.statusCode, 401);

  const cln = await startFakeCln((req, res) => {
    res.end(JSON.stringify({ type: 'mutual', txid: 'e'.repeat(64) }));
  });
  try {
    const req = buildRequest(cln.url, { id: '123x1x0', unilateraltimeout: 0 });
    const res = await run(closeChannel, req);
    assert.equal(res.statusCode, 204);
    assert.deepEqual(req.setTimeoutCalls, [600000]);
    assert.equal(cln.seen[0].path, '/v1/close');
    assert.deepEqual(cln.seen[0].body, { id: '123x1x0', unilateraltimeout: 0 });
  } finally {
    await cln.close();
  }

  const errCln = await startFakeCln((req, res) => {
    res.statusCode = 500;
    res.end(JSON.stringify({ message: 'close failed' }));
  });
  try {
    const res = await run(closeChannel, buildRequest(errCln.url, { id: '123x1x0' }));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'close failed');
  } finally {
    await errCln.close();
  }
});

test('listForwards reverses settled forwards, caps failed/local_failed to the latest 1000, and handles empty or error responses', async () => {
  const noSession = await run(listForwards, { session: {}, body: { status: 'settled' } });
  assert.equal(noSession.statusCode, 401);

  const settledCln = await startFakeCln((req, res) => {
    res.end(JSON.stringify({ forwards: [{ id: 1 }, { id: 2 }, { id: 3 }] }));
  });
  try {
    const res = await run(listForwards, buildRequest(settledCln.url, { status: 'settled' }));
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, [{ id: 3 }, { id: 2 }, { id: 1 }]);
    assert.equal(settledCln.seen[0].path, '/v1/listforwards');
  } finally {
    await settledCln.close();
  }

  const manyForwards = Array.from({ length: 1205 }, (_, i) => ({ id: i }));
  const failedCln = await startFakeCln((req, res) => {
    res.end(JSON.stringify({ forwards: manyForwards }));
  });
  try {
    const resFailed = await run(listForwards, buildRequest(failedCln.url, { status: 'failed' }));
    assert.equal(resFailed.statusCode, 200);
    assert.equal(resFailed.body.length, 1000);
    assert.equal(resFailed.body[0].id, 1204);
    assert.equal(resFailed.body[999].id, 205);

    const resLocal = await run(listForwards, buildRequest(failedCln.url, { status: 'local_failed' }));
    assert.equal(resLocal.statusCode, 200);
    assert.equal(resLocal.body.length, 1000);
    assert.equal(resLocal.body[0].id, 1204);
  } finally {
    await failedCln.close();
  }

  const missingCln = await startFakeCln((req, res) => res.end(JSON.stringify({})));
  try {
    const res = await run(listForwards, buildRequest(missingCln.url, { status: 'settled' }));
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, []);
  } finally {
    await missingCln.close();
  }

  const errCln = await startFakeCln((req, res) => {
    res.statusCode = 500;
    res.end(JSON.stringify({ message: 'listforwards failed' }));
  });
  try {
    const res = await run(listForwards, buildRequest(errCln.url, { status: 'settled' }));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'listforwards failed');
  } finally {
    await errCln.close();
  }
});

test('funderUpdatePolicy posts to /v1/funderupdate and handles errors', async () => {
  const noSession = await run(funderUpdatePolicy, { session: {}, body: {} });
  assert.equal(noSession.statusCode, 401);

  const cln = await startFakeCln((req, res) => {
    res.end(JSON.stringify({ policy: 'match', policy_mod: 100 }));
  });
  try {
    const payload = { policy: 'match', policy_mod: 100 };
    const res = await run(funderUpdatePolicy, buildRequest(cln.url, payload));
    assert.equal(res.statusCode, 200);
    assert.equal(cln.seen[0].path, '/v1/funderupdate');
    assert.deepEqual(cln.seen[0].body, payload);
  } finally {
    await cln.close();
  }

  const errCln = await startFakeCln((req, res) => {
    res.statusCode = 500;
    res.end(JSON.stringify({ message: 'funderupdate failed' }));
  });
  try {
    const res = await run(funderUpdatePolicy, buildRequest(errCln.url));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'funderupdate failed');
  } finally {
    await errCln.close();
  }
});
