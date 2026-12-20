import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';

import { listInvoices, invoiceLookup } from '../../backend/controllers/lnd/invoices.js';
import { Common } from '../../backend/utils/common.js';

// An invoice LND issued for a BOLT 12 offer carries bolt12_detail. LND's REST API gives its
// offer hash and payer id as base64; the UI gets them as hex, the form the offers list uses, so
// an invoice can be matched to its offer.

Common.selectedNode = { index: 1, lnNode: 'test-node', lnImplementation: 'LND', settings: { logLevel: 'ERROR' } };

const OFFER_HASH = 'b15a9c5b9465fca4c2228f5a633bce716ce52c985ef5e3646839879ef8f46ae1';
const PAYER_ID = '033de2f8a4da2b08cf97399040b7bf1e6fb46998490e5bd41c92aa6cce313bd35f';
const b64 = (hex) => Buffer.from(hex, 'hex').toString('base64');
const offerInvoice = () => ({
  memo: 'spike public', r_hash: b64('e986022d38077daf14dbad1d9206b95bf0c5a79351ce883c048d645217d6c6f3'), value: '5000', state: 'SETTLED', payment_request: '',
  bolt12_detail: { offer_hash: b64(OFFER_HASH), invreq_payer_id: b64(PAYER_ID), quantity: '0', payer_note: 'thanks' }
});
const plainInvoice = () => ({ memo: 'plain', r_hash: b64('1f12a1174c1f0beae9ffa5bdeb4d96df7b3f9b35a27bb459acc2b29d8fdfd5e0'), value: '100', state: 'OPEN', payment_request: 'lnbcrt1...' });

const startFakeLnd = async (reply) => {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(reply));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => server.close(resolve)) };
};

const run = async (handler, lnd, query) => {
  const req = {
    session: { selectedNode: {
      index: 1, lnNode: 'test-node', lnImplementation: 'LND',
      authentication: { options: { url: '', rejectUnauthorized: false, json: true, headers: { 'Grpc-Metadata-macaroon': 'macaroon-test' } } },
      settings: { lnServerUrl: lnd.url, logLevel: 'ERROR' }
    } },
    query
  };
  const res = { statusCode: null, body: null };
  const done = new Promise((resolve) => {
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (payload) => { res.body = payload; resolve(); return res; };
  });
  handler(req, res, null);
  await done;
  return res;
};

test('listInvoices: an offer\'s invoice gives its offer hash and payer id as hex', async () => {
  const lnd = await startFakeLnd({ invoices: [offerInvoice(), plainInvoice()], last_index_offset: '2', first_index_offset: '1' });
  try {
    const res = await run(listInvoices, lnd, {});

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.invoices[0].bolt12_detail, { offer_hash: OFFER_HASH, invreq_payer_id: PAYER_ID, quantity: '0', payer_note: 'thanks' });
    assert.equal(res.body.invoices[0].memo, 'spike public');
    assert.equal(res.body.invoices[1].bolt12_detail, undefined);
  } finally { await lnd.close(); }
});

test('invoiceLookup: an offer\'s invoice gives its offer hash and payer id as hex', async () => {
  const lnd = await startFakeLnd(offerInvoice());
  try {
    const res = await run(invoiceLookup, lnd, { payment_hash: '6YYCLTgHfa8U260dkga5W_DFp5NRzog8BI1kUhfWxvM=' });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.bolt12_detail, { offer_hash: OFFER_HASH, invreq_payer_id: PAYER_ID, quantity: '0', payer_note: 'thanks' });
  } finally { await lnd.close(); }
});

test('listInvoices: a bolt12_detail that is not an object is left as it is', async () => {
  const lnd = await startFakeLnd({ invoices: [{ ...plainInvoice(), bolt12_detail: null }], last_index_offset: '1', first_index_offset: '1' });
  try {
    const res = await run(listInvoices, lnd, {});

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.invoices[0].bolt12_detail, null);
  } finally { await lnd.close(); }
});
