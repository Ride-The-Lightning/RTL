import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';

import axios from 'axios';

import { sendPayment } from '../../backend/controllers/lnd/payments.js';

const PAYMENT = { payment_request: 'lnbcrt100u1testinvoice', amp: false };
const IN_FLIGHT = JSON.stringify({ result: { status: 'IN_FLIGHT', payment_hash: 'ab'.repeat(32) } }) + '\n';
const SUCCEEDED = JSON.stringify({ result: { status: 'SUCCEEDED', payment_hash: 'ab'.repeat(32), fee_msat: '1000' } }) + '\n';

// A fake LND whose /v2/router/send is answered by `answer`.
const startFakeLnd = async (answer) => {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push(req.method + ' ' + req.url);
    answer(res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    seen,
    close: () => new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    })
  };
};

const reply = (body, status = 200) => (res) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(body);
};

const buildRequest = (url, body) => ({
  session: {
    selectedNode: {
      index: 1,
      lnNode: 'test-node',
      lnImplementation: 'LND',
      authentication: { options: { url: '', rejectUnauthorized: false, json: true, headers: { 'Grpc-Metadata-macaroon': 'mac' } } },
      settings: { lnServerUrl: url, logLevel: 'ERROR' }
    }
  },
  body
});

// Resolves with every answer given to the browser, once the first has had time to be followed by another.
const send = async (url, body = { ...PAYMENT }) => {
  const answers = [];
  await new Promise((resolve, reject) => {
    const noAnswer = setTimeout(() => reject(new Error('sendPayment did not answer')), 5000);
    const res = { statusCode: null, headersSent: false };
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (payload) => {
      answers.push({ statusCode: res.statusCode, body: payload });
      res.headersSent = true;
      clearTimeout(noAnswer);
      setTimeout(resolve, 50);
      return res;
    };
    sendPayment(buildRequest(url, body), res, null);
  });
  assert.equal(answers.length, 1);
  return answers[0];
};

const sendTo = async (answer) => {
  const lnd = await startFakeLnd(answer);
  try {
    const res = await send(lnd.url);
    assert.deepEqual(lnd.seen, ['POST /v2/router/send']);
    return res;
  } finally {
    await lnd.close();
  }
};

const assertUnknown = (res) => {
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.type, 'unknown');
  assert.match(res.body.error, /may still complete/);
  assert.match(res.body.error, /Check Payments before trying again/);
  assert.doesNotMatch(res.body.message + res.body.error, /fail/i);
};

test('sendPayment: a stream that ends in flight is answered as unknown', async () => {
  assertUnknown(await sendTo(reply(IN_FLIGHT + IN_FLIGHT)));
});

test('sendPayment: a single in-flight update, which arrives already parsed, is answered as unknown', async () => {
  assertUnknown(await sendTo(reply(IN_FLIGHT)));
});

test('sendPayment: an empty stream is answered as unknown', async () => {
  assertUnknown(await sendTo(reply('')));
});

test('sendPayment: an error or a cut line after an in-flight update is answered as unknown', async () => {
  assertUnknown(await sendTo(reply(IN_FLIGHT + JSON.stringify({ error: { code: 2, message: 'router shutting down' } }) + '\n')));
  assertUnknown(await sendTo(reply(IN_FLIGHT + '{"result":{"sta')));
});

test('sendPayment: a single SUCCEEDED update, which arrives already parsed, is a sent payment', async () => {
  const res = await sendTo(reply(SUCCEEDED));
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.status, 'SUCCEEDED');
  assert.equal(res.body.payment_hash, 'ab'.repeat(32));
});

test('sendPayment: SUCCEEDED after in-flight updates is a sent payment', async () => {
  const res = await sendTo(reply(IN_FLIGHT + SUCCEEDED));
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.status, 'SUCCEEDED');
});

test('sendPayment: a single FAILED update is a failure, with or without a reason', async () => {
  const withReason = await sendTo(reply(JSON.stringify({ result: { status: 'FAILED', failure_reason: 'FAILURE_REASON_TIMEOUT' } })));
  assert.equal(withReason.statusCode, 500);
  assert.equal(withReason.body.error.trim(), 'Timeout');
  assert.equal(withReason.body.type, undefined);
  const withoutReason = await sendTo(reply(JSON.stringify({ result: { status: 'FAILED' } })));
  assert.equal(withoutReason.body.error.trim(), 'Error');
  assert.equal(withoutReason.body.type, undefined);
});

test('sendPayment: a timeout after the request was sent is answered as unknown', async (t) => {
  const timeouts = [];
  const axiosRequest = axios.request.bind(axios);
  // The real limit is a minute at least, so the call goes out with a short one.
  t.mock.method(axios, 'request', (config) => {
    timeouts.push(config.timeout);
    return axiosRequest({ ...config, timeout: 200 });
  });
  assertUnknown(await sendTo(() => {}));
  assertUnknown(await sendTo((res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.write(IN_FLIGHT);
  }));
  assert.deepEqual(timeouts, [660000, 660000]);
});

test('sendPayment: a connection lost after the request was sent is answered as unknown', async () => {
  assertUnknown(await sendTo((res) => res.destroy()));
});

test('sendPayment: a gateway error from a proxy in front of LND is answered as unknown', async () => {
  assertUnknown(await sendTo(reply('<html>504 Gateway Time-out</html>', 504)));
});

test('sendPayment: a payment LND refuses is still a failure, with its reason', async () => {
  const res = await sendTo(reply(JSON.stringify({ error: { code: 6, message: 'invoice is already paid' } }), 500));
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.error, 'invoice is already paid');
  assert.equal(res.body.type, undefined);
});

test('sendPayment: a payment that never reached LND is still a failure', async () => {
  const lnd = await startFakeLnd(() => {});
  await lnd.close();
  const res = await send(lnd.url);
  assert.equal(res.statusCode, 503);
  assert.match(res.body.error, /ECONNREFUSED/);
  assert.equal(res.body.type, undefined);
});
