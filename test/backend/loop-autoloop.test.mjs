import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';

import * as loop from '../../backend/controllers/shared/loop.js';

// Easy Autoloop settings. loopd keeps one set of liquidity parameters and its REST call to save
// them replaces the whole set, so the update handler reads the current set, changes only the
// Easy Autoloop fields and sends everything else back as it was.

// The parameters as loopd 0.35 returns them, with a rule set from the command line.
const RULE = { channel_id: '123456', swap_type: 'LOOP_OUT', pubkey: '', type: 'THRESHOLD', incoming_threshold: 20, outgoing_threshold: 30 };
const PARAMS = {
  rules: [RULE], fee_ppm: '20000', sweep_fee_rate_sat_per_vbyte: '0', max_swap_fee_ppm: '0', max_routing_fee_ppm: '0',
  max_prepay_routing_fee_ppm: '0', max_prepay_sat: '0', max_miner_fee_sat: '0', sweep_conf_target: 100, failure_backoff_sec: '86400',
  autoloop: false, autoloop_budget_sat: '335544', autoloop_budget_start_sec: '0', auto_max_in_flight: '1', min_swap_amount: '0',
  max_swap_amount: '0', htlc_conf_target: 6, autoloop_dest_address: '', autoloop_budget_refresh_period_sec: '604800',
  autoloop_budget_last_refresh: '1797731173', easy_autoloop: false, easy_autoloop_local_target_sat: '0', account: '',
  account_addr_type: 'ADDRESS_TYPE_UNKNOWN', easy_asset_params: {}, fast_swap_publication: true, easy_autoloop_excluded_peers: [],
  loop_in_source: 'LOOP_IN_SOURCE_WALLET'
};

// A loopd that keeps its parameters in memory: GET returns them, POST replaces them.
// `readBack` decides what a GET answers once a POST has been accepted: 'ok' (the parameters),
// 'error' (a 500) or 'drop' (the connection is closed without an answer).
const startFakeLoop = async (initial = PARAMS, postReply = null, readBack = 'ok') => {
  const state = { params: structuredClone(initial), saved: false };
  const seen = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      seen.push({ method: req.method, path: req.url, body: raw ? JSON.parse(raw) : null });
      if (req.url !== '/v1/liquidity/params') { res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end('{}'); }
      if (req.method === 'POST') {
        if (postReply) { res.writeHead(postReply[0], { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(postReply[1])); }
        state.params = JSON.parse(raw).parameters;
        state.saved = true;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end('{}');
      }
      if (state.saved && readBack === 'drop') { return req.socket.destroy(); }
      if (state.saved && readBack === 'error') { res.writeHead(500, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ code: 2, message: 'unavailable', details: [] })); }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(typeof state.params === 'string' ? state.params : JSON.stringify(state.params));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, seen, state, close: () => new Promise((resolve) => server.close(resolve)) };
};

const buildRequest = (swapServerUrl, body = {}) => ({
  session: { selectedNode: { index: 1, lnNode: 'node', lnImplementation: 'LND', authentication: {}, settings: { swapServerUrl, logLevel: 'ERROR' } } },
  query: {},
  params: {},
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

const run = async (handler, req) => { const res = buildResponse(); handler(req, res, null); await res.done; return res; };
const posts = (fake) => fake.seen.filter((r) => r.method === 'POST');

const ENABLE = { easyAutoloop: true, localTargetSat: 2000000, budgetSat: 50000, budgetRefreshPeriodSec: 1209600, feePpm: 15000 };

test('autoloop: returns the Easy Autoloop settings and whether other settings exist', async () => {
  const fake = await startFakeLoop();
  try {
    const res = await run(loop.autoloop, buildRequest(fake.url));
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, {
      easy_autoloop: false, easy_autoloop_local_target_sat: '0', autoloop_budget_sat: '335544',
      autoloop_budget_refresh_period_sec: '604800', fee_ppm: '20000', fee_categories_set: false, autoloop: false, rules_count: 1
    });
    assert.deepEqual(fake.seen.map((r) => r.method + ' ' + r.path), ['GET /v1/liquidity/params']);
  } finally { await fake.close(); }
});

test('autoloop: reports fee limits set per category', async () => {
  const fake = await startFakeLoop({ ...PARAMS, fee_ppm: '0', max_swap_fee_ppm: '5000', max_miner_fee_sat: '15000' });
  try {
    const res = await run(loop.autoloop, buildRequest(fake.url));
    assert.equal(res.body.fee_ppm, '0');
    assert.equal(res.body.fee_categories_set, true);
  } finally { await fake.close(); }
});

test('autoloop: a reply that is not a set of liquidity parameters is a 502', async () => {
  for (const params of ['<html>Terminal</html>', {}, []]) {
    const fake = await startFakeLoop(params);
    try {
      const res = await run(loop.autoloop, buildRequest(fake.url));
      assert.equal(res.statusCode, 502, JSON.stringify(params));
    } finally { await fake.close(); }
  }
});

test('autoloop: a loopd without Easy Autoloop is reported as such, on read and on update', async () => {
  const { easy_autoloop: dropped1, easy_autoloop_local_target_sat: dropped2, ...old } = PARAMS;
  const fake = await startFakeLoop(old);
  try {
    for (const res of [await run(loop.autoloop, buildRequest(fake.url)), await run(loop.updateAutoloop, buildRequest(fake.url, ENABLE))]) {
      assert.equal(res.statusCode, 501);
      assert.match(res.body.error, /does not support Easy Autoloop/);
    }
    assert.equal(posts(fake).length, 0);
  } finally { await fake.close(); }
});

test('updateAutoloop: changes the Easy Autoloop fields and sends every other parameter back unchanged', async () => {
  const fake = await startFakeLoop();
  try {
    const res = await run(loop.updateAutoloop, buildRequest(fake.url, ENABLE));
    assert.equal(res.statusCode, 200);
    assert.deepEqual(fake.seen.map((r) => r.method + ' ' + r.path), ['GET /v1/liquidity/params', 'POST /v1/liquidity/params', 'GET /v1/liquidity/params']);
    assert.deepEqual(posts(fake)[0].body, {
      parameters: {
        ...PARAMS, autoloop: true, easy_autoloop: true, easy_autoloop_local_target_sat: '2000000', autoloop_budget_sat: '50000',
        autoloop_budget_refresh_period_sec: '1209600', fee_ppm: '15000'
      }
    });
    // The answer is what loopd holds after the save, not what was asked for.
    assert.deepEqual(res.body, {
      easy_autoloop: true, easy_autoloop_local_target_sat: '2000000', autoloop_budget_sat: '50000',
      autoloop_budget_refresh_period_sec: '1209600', fee_ppm: '15000', fee_categories_set: false, autoloop: true, rules_count: 1
    });
  } finally { await fake.close(); }
});

// loopd dispatches Easy Autoloop swaps only while its general autoloop switch is on as well, and
// with that switch on and Easy Autoloop off it acts on the threshold rules instead.
test('updateAutoloop: switching off stops automatic swaps and changes nothing else', async () => {
  const on = { ...PARAMS, autoloop: true, easy_autoloop: true, easy_autoloop_local_target_sat: '2000000' };
  const fake = await startFakeLoop(on);
  try {
    const res = await run(loop.updateAutoloop, buildRequest(fake.url, { easyAutoloop: false }));
    assert.equal(res.statusCode, 200);
    assert.deepEqual(posts(fake)[0].body, { parameters: { ...on, autoloop: false, easy_autoloop: false } });
    assert.equal(res.body.easy_autoloop, false);
    assert.equal(res.body.autoloop, false);
    assert.equal(res.body.easy_autoloop_local_target_sat, '2000000');
  } finally { await fake.close(); }
});

test('updateAutoloop: switching off when Easy Autoloop is already off leaves rule-based autoloop running', async () => {
  const rules = { ...PARAMS, autoloop: true, easy_autoloop: false };
  const fake = await startFakeLoop(rules);
  try {
    const res = await run(loop.updateAutoloop, buildRequest(fake.url, { easyAutoloop: false }));
    assert.equal(res.statusCode, 200);
    assert.deepEqual(posts(fake)[0].body, { parameters: rules });
    assert.equal(res.body.autoloop, true);
  } finally { await fake.close(); }
});

test('updateAutoloop: the fee limit is left alone when it is not sent', async () => {
  const categories = { ...PARAMS, fee_ppm: '0', max_swap_fee_ppm: '5000' };
  const fake = await startFakeLoop(categories);
  try {
    const { feePpm, ...body } = ENABLE;
    const res = await run(loop.updateAutoloop, buildRequest(fake.url, body));
    assert.equal(res.statusCode, 200);
    assert.equal(posts(fake)[0].body.parameters.fee_ppm, '0');
    assert.equal(posts(fake)[0].body.parameters.max_swap_fee_ppm, '5000');
  } finally { await fake.close(); }
});

test('updateAutoloop: refuses a body it cannot apply, before asking loopd anything', async () => {
  const bad = [
    [{}, 'easyAutoloop'],
    [{ ...ENABLE, easyAutoloop: 'false' }, 'easyAutoloop'],
    [{ ...ENABLE, easyAutoloop: 1 }, 'easyAutoloop'],
    [{ easyAutoloop: true }, 'localTargetSat'],
    [{ ...ENABLE, localTargetSat: 0 }, 'localTargetSat'],
    [{ ...ENABLE, localTargetSat: '2000000' }, 'localTargetSat'],
    [{ ...ENABLE, localTargetSat: 1.5 }, 'localTargetSat'],
    [{ ...ENABLE, budgetSat: undefined }, 'budgetSat'],
    [{ ...ENABLE, budgetSat: -1 }, 'budgetSat'],
    [{ ...ENABLE, budgetSat: 0 }, 'budgetSat'],
    [{ ...ENABLE, budgetRefreshPeriodSec: 0 }, 'budgetRefreshPeriodSec'],
    [{ ...ENABLE, budgetRefreshPeriodSec: 2 ** 60 }, 'budgetRefreshPeriodSec'],
    [{ ...ENABLE, feePpm: 0 }, 'feePpm'],
    [{ ...ENABLE, feePpm: 1000001 }, 'feePpm'],
    [{ easyAutoloop: false, budgetSat: -5 }, 'budgetSat']
  ];
  const fake = await startFakeLoop();
  try {
    for (const [body, field] of bad) {
      const res = await run(loop.updateAutoloop, buildRequest(fake.url, body));
      assert.equal(res.statusCode, 400, JSON.stringify(body));
      assert.match(res.body.message, new RegExp('^' + field + ' must be '), JSON.stringify(body));
    }
    assert.deepEqual(fake.seen, []);
  } finally { await fake.close(); }
});

test('updateAutoloop: an error from loopd on save is passed on, and the settings are not reported as saved', async () => {
  const fake = await startFakeLoop(PARAMS, [400, { code: 3, message: 'fee ppm must be in [1, 1000000]', details: [] }]);
  try {
    const res = await run(loop.updateAutoloop, buildRequest(fake.url, ENABLE));
    assert.equal(res.statusCode, 400);
    assert.match(JSON.stringify(res.body), /fee ppm must be in/);
    assert.equal(fake.state.params.easy_autoloop, false);
  } finally { await fake.close(); }
});

test('updateAutoloop: a first reply that is not a set of parameters stops the save', async () => {
  const fake = await startFakeLoop('<html>Terminal</html>');
  try {
    const res = await run(loop.updateAutoloop, buildRequest(fake.url, ENABLE));
    assert.equal(res.statusCode, 502);
    assert.equal(posts(fake).length, 0);
  } finally { await fake.close(); }
});

// Once loopd has accepted the save the new settings are in force, whatever happens to the read
// that follows it. Answering as for a refused save would leave the operator believing nothing
// changed.
for (const readBack of ['error', 'drop']) {
  test('updateAutoloop: a read-back that fails (' + readBack + ') after an accepted save is not reported as a failed save', async () => {
    const fake = await startFakeLoop(PARAMS, null, readBack);
    try {
      const res = await run(loop.updateAutoloop, buildRequest(fake.url, ENABLE));
      assert.equal(fake.state.params.easy_autoloop, true);
      assert.equal(res.statusCode, 502);
      assert.match(res.body.error, /^The settings were sent, but /);
      assert.match(res.body.error, /Reload this screen to see what is saved/);
    } finally { await fake.close(); }
  });
}

test('updateAutoloop: a save that loopd does not answer is still reported as a failed save', async () => {
  const fake = await startFakeLoop(PARAMS, [500, { code: 2, message: 'unavailable', details: [] }]);
  try {
    const res = await run(loop.updateAutoloop, buildRequest(fake.url, ENABLE));
    assert.equal(res.statusCode, 500);
    assert.doesNotMatch(JSON.stringify(res.body), /settings were sent/);
    assert.equal(fake.state.params.easy_autoloop, false);
  } finally { await fake.close(); }
});
