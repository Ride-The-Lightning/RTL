import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';

import axios from 'axios';

import { postPayment as clnPostPayment } from '../../backend/controllers/cln/payments.js';
import { postPayment as eclPostPayment, sendPaymentToRoute } from '../../backend/controllers/eclair/payments.js';

const INVOICE = { paymentType: 'INVOICE', bolt11: 'lnbcrt100u1testinvoice' };
const KEYSEND = { paymentType: 'KEYSEND', destination: '02'.padEnd(66, 'a'), amount_msat: 1000 };
const OFFER = { paymentType: 'OFFER', bolt11: 'lni1testinvoice', bolt12: 'lno1testoffer', amount_msat: 1000000, saveToDB: false };
const PAYMENTS = [
  { name: 'CLN invoice', implementation: 'CLN', controller: clnPostPayment, body: INVOICE },
  { name: 'CLN keysend', implementation: 'CLN', controller: clnPostPayment, body: KEYSEND },
  { name: 'Eclair invoice', implementation: 'ECL', controller: eclPostPayment, body: { invoice: 'lnbcrt100u1testinvoice' } },
  { name: 'Eclair route', implementation: 'ECL', controller: sendPaymentToRoute, body: { shortChannelIds: '1x1x0', invoice: 'lnbcrt100u1testinvoice', amountMsat: 1000 } }
];
const [CLN_INVOICE, , ECL_INVOICE] = PAYMENTS;

const reply = (body, status = 200) => (req, res) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};
const noReply = () => {};
const partialReply = (req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.write('{');
};

// Pays through a fake node that answers with `answer`, or through one that is down when there is none.
const pay = async ({ implementation, controller, body }, answer) => {
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => answer(req, res));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const close = () => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  });
  if (!answer) { await close(); }
  const answers = [];
  try {
    await new Promise((resolve, reject) => {
      const noAnswer = setTimeout(() => reject(new Error('the payment was not answered')), 5000);
      const res = { statusCode: null, headersSent: false };
      res.status = (code) => { res.statusCode = code; return res; };
      res.json = (payload) => {
        answers.push({ statusCode: res.statusCode, body: payload });
        res.headersSent = true;
        clearTimeout(noAnswer);
        setTimeout(resolve, 50);
        return res;
      };
      const selectedNode = {
        index: 1,
        lnNode: 'test-node',
        lnImplementation: implementation,
        authentication: { options: { url: '', rejectUnauthorized: false, json: true, headers: {} } },
        settings: { lnServerUrl: url, logLevel: 'ERROR' }
      };
      controller({ session: { selectedNode }, body: { ...body } }, res, null);
    });
  } finally {
    if (answer) { await close(); }
  }
  assert.equal(answers.length, 1);
  return answers[0];
};

const shortenTimeout = (t) => {
  const axiosRequest = axios.request.bind(axios);
  t.mock.method(axios, 'request', (config) => axiosRequest({ ...config, timeout: 200 }));
};

const assertUnknown = (res) => {
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.type, 'unknown');
  assert.match(res.body.error, /may still complete/);
  assert.match(res.body.error, /Check Payments before trying again/);
};

const assertFailed = (res, statusCode, error) => {
  assert.equal(res.statusCode, statusCode);
  assert.equal(res.body.type, undefined);
  assert.match(res.body.error, error);
};

for (const payment of PAYMENTS) {
  test(payment.name + ': a timeout after the payment was sent is answered as unknown', async (t) => {
    shortenTimeout(t);
    assertUnknown(await pay(payment, noReply));
    assertUnknown(await pay(payment, partialReply));
  });

  test(payment.name + ': a lost connection or a proxy error is answered as unknown', async () => {
    assertUnknown(await pay(payment, (req) => req.socket.destroy()));
    assertUnknown(await pay(payment, reply('<html>504 Gateway Time-out</html>', 504)));
  });

  test(payment.name + ': a payment that never reached the node is still a failure', async () => {
    assertFailed(await pay(payment), 503, /ECONNREFUSED/);
  });
}

test('CLN: a payment the node reports as pending, or answers without a body, is unknown', async () => {
  assertUnknown(await pay(CLN_INVOICE, reply({ status: 'pending', payment_hash: 'ab'.repeat(32) }, 201)));
  assertUnknown(await pay(CLN_INVOICE, reply('', 201)));
});

test('CLN: error code 200, a payment still in progress, is unknown', async () => {
  assertUnknown(await pay(CLN_INVOICE, reply({ code: 200, message: 'Stopped retrying during payment attempt' }, 500)));
  assertUnknown(await pay(CLN_INVOICE, reply({ error: { code: 200, message: 'Stopped retrying during payment attempt' } }, 500)));
});

test('CLN: an error clnrest answers with when lightningd stopped mid-payment is unknown', async () => {
  assertUnknown(await pay(CLN_INVOICE, reply({ code: null, data: null, message: 'no response from lightningd' }, 500)));
});

test('CLN: a payment the node fails keeps its reason', async () => {
  assertFailed(await pay(CLN_INVOICE, reply({ code: 205, message: 'Unable to find a route' }, 500)), 500, /Unable to find a route/);
});

test('CLN: a completed payment is still answered as sent', async () => {
  const res = await pay(CLN_INVOICE, reply({ status: 'complete' }, 201));
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.paymentResponse.status, 'complete');
});

test('CLN: a timeout while checking an offer invoice, before anything was paid, is a failure', async (t) => {
  shortenTimeout(t);
  const seen = [];
  const res = await pay({ ...CLN_INVOICE, body: OFFER }, (req) => { seen.push(req.url); });
  assertFailed(res, 500, /timeout/);
  assert.deepEqual(seen, ['/v1/decode']);
});

test('CLN: a timeout while paying a checked offer invoice is unknown', async (t) => {
  shortenTimeout(t);
  const answers = [{ type: 'bolt12 invoice', offer_id: 'a', invoice_amount_msat: 1000000 }, { type: 'bolt12 offer', offer_id: 'a' }];
  assertUnknown(await pay({ ...CLN_INVOICE, body: OFFER }, (req, res) => {
    if (req.url === '/v1/decode') { reply(answers.shift())(req, res); }
  }));
});

test('Eclair: a payment refused with a 400 is a failure, and a 500, which may be an internal timeout, is unknown', async () => {
  assertFailed(await pay(ECL_INVOICE, reply({ error: 'API call failed' }, 400)), 500, /API call failed/);
  assertUnknown(await pay(ECL_INVOICE, reply({ error: 'API call failed' }, 500)));
});

test('Eclair: an accepted payment is still answered with its id', async () => {
  const res = await pay(ECL_INVOICE, reply('"11111111-2222-3333-4444-555555555555"'));
  assert.equal(res.statusCode, 201);
  assert.equal(res.body, '11111111-2222-3333-4444-555555555555');
});
