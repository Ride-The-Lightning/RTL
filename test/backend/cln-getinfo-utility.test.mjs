import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test, { after, afterEach, beforeEach } from 'node:test';

import { getInfo } from '../../backend/controllers/cln/getInfo.js';
import { decodePayment, signMessage, verifyMessage } from '../../backend/controllers/cln/utility.js';
import { CLWSClient } from '../../backend/controllers/cln/webSocketClient.js';
import { Common } from '../../backend/utils/common.js';

const savedSelectedNode = Common.selectedNode;
beforeEach(() => {
  Common.selectedNode = { index: 1, lnNode: 'cln-node', lnImplementation: 'CLN', settings: { logLevel: 'ERROR' } };
});
afterEach(() => {
  Common.selectedNode = savedSelectedNode;
});

after(() => {
  delete CLWSClient.webSocketClients[-1];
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

const buildRequest = (url, body = {}, headers = { rune: 'test-rune' }) => ({
  session: {
    selectedNode: {
      index: 1,
      lnNode: 'cln-node',
      lnImplementation: 'CLN',
      authentication: {
        runeValue: headers ? headers.rune : '',
        options: { url: '', rejectUnauthorized: false, json: true, headers }
      },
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

test('getInfo maps Bitcoin, Liquid, and Litecoin networks, builds uris, and records node versions', async () => {
  const cases = [
    { network: 'regtest', expectedChain: 'Bitcoin', expectedNetwork: 'Regtest' },
    { network: 'liquid-regtest', expectedChain: 'Liquid', expectedNetwork: 'Liquid-regtest' },
    { network: 'litecoin', expectedChain: '', expectedNetwork: '' }
  ];

  for (const tc of cases) {
    const cln = await startFakeCln((req, res) => {
      res.end(JSON.stringify({
        id: '02' + 'a'.repeat(64),
        alias: 'cln-alice',
        network: tc.network,
        version: 'v24.08',
        api_version: '0.1',
        address: [{ address: '127.0.0.1', port: 9735 }]
      }));
    });
    try {
      const req = buildRequest(cln.url);
      const res = await run(getInfo, req);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.lnImplementation, 'Core Lightning');
      assert.deepEqual(res.body.chains, [{ chain: tc.expectedChain, network: tc.expectedNetwork }]);
      assert.deepEqual(res.body.uris, ['02' + 'a'.repeat(64) + '@127.0.0.1:9735']);
      assert.equal(req.session.selectedNode.lnVersion, 'v24.08');
      assert.equal(req.session.selectedNode.api_version, '0.1');
    } finally {
      await cln.close();
    }
  }
});

test('getInfo rejects missing rune with 502 and surfaces upstream errors', async () => {
  const noRuneReq = buildRequest('http://127.0.0.1:1', {}, {});
  noRuneReq.session.selectedNode.authentication.runePath = '';
  const noRuneRes = await run(getInfo, noRuneReq);
  assert.equal(noRuneRes.statusCode, 502);
  assert.equal(noRuneRes.body.message, 'Bad rune');

  const errCln = await startFakeCln((req, res) => { res.statusCode = 500; res.end(JSON.stringify({ message: 'getinfo failed' })); });
  try {
    const res = await run(getInfo, buildRequest(errCln.url));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'getinfo failed');
  } finally {
    await errCln.close();
  }
});

test('utility endpoints decodePayment, signMessage, and verifyMessage forward requests and handle errors', async () => {
  for (const [fn, path, okStatus, errMsg, payload] of [
    [decodePayment, '/v1/decode', 200, 'Decode Payment Error', { string: 'lnbcrt1...' }],
    [signMessage, '/v1/signmessage', 201, 'Sign Message Error', { message: 'hello' }],
    [verifyMessage, '/v1/checkmessage', 201, 'Verify Message Error', { message: 'hello', zbase: 'sig' }]
  ]) {
    const noSession = await run(fn, { session: {}, body: payload });
    assert.equal(noSession.statusCode, 401);

    const okCln = await startFakeCln((req, res) => res.end(JSON.stringify({ ok: true })));
    try {
      const res = await run(fn, buildRequest(okCln.url, payload));
      assert.equal(res.statusCode, okStatus);
      assert.equal(okCln.seen[0].path, path);
      assert.deepEqual(okCln.seen[0].body, payload);
    } finally {
      await okCln.close();
    }

    const errCln = await startFakeCln((req, res) => { res.statusCode = 500; res.end(JSON.stringify({ message: errMsg })); });
    try {
      const res = await run(fn, buildRequest(errCln.url, payload));
      assert.equal(res.statusCode, 500);
      assert.equal(res.body.message, errMsg);
    } finally {
      await errCln.close();
    }
  }
});
