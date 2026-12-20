import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';

import { listOffers, createOffer, disableOffer, enableOffer } from '../../backend/controllers/lnd/offers.js';
import lndOffersRoutes from '../../backend/routes/lnd/offers.js';
import { Common } from '../../backend/utils/common.js';

// LND's BOLT 12 offer calls (0.22.0, Invoices sub-server) behind RTL's /api/lnd/offers routes.
// The replies below are the shapes a 0.22.0 node gave on the regtest fixture: bytes as base64,
// 64-bit numbers as strings, and a list that holds only the encoded offer, so each offer's
// description, amount and expiry come from a decode call.

Common.selectedNode = { index: 1, lnNode: 'test-node', lnImplementation: 'LND', settings: { logLevel: 'ERROR' } };

const HASH_A = 'b15a9c5b9465fca4c2228f5a633bce716ce52c985ef5e3646839879ef8f46ae1';
const HASH_B = '33ecf87066539f1a6058341aecdf8711afcfd9bde37c83c32a85f8e863c3ad5c';
const ISSUER = '0232706ef3dba610f81895e9bef47152154b103855ce53fa86ce392ab0504cf8e0';
const OFFER_A = 'lno1qgsqvgnwgcg35z6ee2h3yczraddm72xrfua9uve2rlrm9deu7xyfzrcgqdxyksq2p3ehq6ttv5s8qatzd35kx93pqge8qmhnmwnpp7qcjh5maar32g25kypc2h89875xecuj4vzsfnuwq';
const OFFER_B = 'lno1qgsqvgnwgcg35z6ee2h3yczraddm72xrfua9uve2rlrm9deu7xyfzrcgqdxyksq2p4ehq6ttv5sxymrfdejx2eqsl5q5gqs6yr4k8533nnupdjwk2c5rls6ejs8jlfddtdzl0xclq473w';
const b64 = (hex) => Buffer.from(hex, 'hex').toString('base64');

const LISTED_A = { index: '1', offer: OFFER_A, offer_hash: b64(HASH_A), disabled: false, creation_date: '1797799997' };
const LISTED_B = { index: '2', offer: OFFER_B, offer_hash: b64(HASH_B), disabled: true, creation_date: '1797800050' };
const DECODED_A = {
  offer_hash: b64(HASH_A), description: 'spike public', amount: '5000000', issuer: '', absolute_expiry: '1900000000', quantity_max: '5',
  offer_issuer_id: b64(ISSUER), offer_paths: [], features: '', chains: ['06226e46111a0b59caaf126043eb5bbf28c34f3a5e332a1fc7b2b73cf188910f'], currency: ''
};
// A blinded offer names no node and has paths; this one leaves the amount to the payer.
const DECODED_B = { offer_hash: b64(HASH_B), description: 'spike blinded', issuer: '', offer_issuer_id: '', offer_paths: [{ blinded_hops: [] }], features: '', chains: [], currency: '' };

// A fake LND: `routes` maps "METHOD path" (without the query) to a reply or a function of the
// request; anything else answers 404 the way LND's REST proxy does for an unknown path.
const startFakeLnd = async (routes) => {
  const seen = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const [path, query = ''] = req.url.split('?');
      seen.push({ method: req.method, path, query, macaroon: req.headers['grpc-metadata-macaroon'], body });
      const route = routes[req.method + ' ' + path];
      const reply = typeof route === 'function' ? route({ path, query, body }) : route;
      if (reply === undefined) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ code: 5, message: 'Not Found', details: [] }));
      }
      res.writeHead(reply.status || 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(reply.status ? reply.body : reply));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, seen, close: () => new Promise((resolve) => server.close(resolve)) };
};

const buildRequest = (lnd, { body = {}, query = {} } = {}) => ({
  session: {
    selectedNode: {
      index: 1, lnNode: 'test-node', lnImplementation: 'LND',
      authentication: { options: { url: '', rejectUnauthorized: false, json: true, headers: { 'Grpc-Metadata-macaroon': 'macaroon-test' } } },
      settings: { lnServerUrl: lnd.url, logLevel: 'ERROR' }
    }
  },
  body,
  query
});

const run = async (handler, req) => {
  const res = { statusCode: null, body: null };
  const done = new Promise((resolve) => {
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (payload) => { res.body = payload; resolve(); return res; };
  });
  handler(req, res, null);
  await done;
  return res;
};

const OFFERS_OFF = { status: 400, body: { code: 9, message: 'BOLT 12 offers are disabled: start lnd with --protocol.bolt12-offers and --db.use-native-sql', details: [] } };

// ---------------------------------------------------------------- list

test('listOffers: answers each offer with its decoded details, hashes and node id as hex', async () => {
  const lnd = await startFakeLnd({
    'GET /v2/invoices/offers': { offers: [LISTED_A, LISTED_B], last_index_offset: '2' },
    ['GET /v2/invoices/decodeoffer/' + OFFER_A]: DECODED_A,
    ['GET /v2/invoices/decodeoffer/' + OFFER_B]: DECODED_B
  });
  try {
    const res = await run(listOffers, buildRequest(lnd));

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, {
      offers: [
        {
          index: '1', offer: OFFER_A, offer_hash: HASH_A, disabled: false, creation_date: '1797799997', decoded: true,
          description: 'spike public', amount_msat: '5000000', absolute_expiry: '1900000000', quantity_max: '5', issuer_id: ISSUER, blinded: false
        },
        {
          index: '2', offer: OFFER_B, offer_hash: HASH_B, disabled: true, creation_date: '1797800050', decoded: true,
          description: 'spike blinded', amount_msat: '0', absolute_expiry: '0', quantity_max: null, issuer_id: '', blinded: true
        }
      ]
    });
    assert.equal(lnd.seen[0].macaroon, 'macaroon-test');
    assert.ok(lnd.seen.every((call) => call.method === 'GET'));
  } finally { await lnd.close(); }
});

test('listOffers: reads every page of LND\'s list', async () => {
  const page = (from, count) => Array.from({ length: count }, (unused, i) => ({ ...LISTED_A, index: String(from + i) }));
  const lnd = await startFakeLnd({
    'GET /v2/invoices/offers': ({ query }) => {
      const offset = +new URLSearchParams(query).get('index_offset');
      return offset === 0 ? { offers: page(1, 100), last_index_offset: '100' } : { offers: page(101, 3), last_index_offset: '103' };
    },
    ['GET /v2/invoices/decodeoffer/' + OFFER_A]: DECODED_A
  });
  try {
    const res = await run(listOffers, buildRequest(lnd));

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.offers.length, 103);
    assert.equal(res.body.offers[102].index, '103');
    const lists = lnd.seen.filter((call) => call.path === '/v2/invoices/offers').map((call) => call.query);
    assert.deepEqual(lists, ['index_offset=0&num_max_offers=100', 'index_offset=100&num_max_offers=100']);
  } finally { await lnd.close(); }
});

test('listOffers: an offer that cannot be decoded is still listed, without details', async () => {
  const lnd = await startFakeLnd({
    'GET /v2/invoices/offers': { offers: [LISTED_A, LISTED_B], last_index_offset: '2' },
    ['GET /v2/invoices/decodeoffer/' + OFFER_A]: { status: 500, body: { code: 2, message: 'boom', details: [] } },
    ['GET /v2/invoices/decodeoffer/' + OFFER_B]: DECODED_B
  });
  try {
    const res = await run(listOffers, buildRequest(lnd));

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.offers[0], { index: '1', offer: OFFER_A, offer_hash: HASH_A, disabled: false, creation_date: '1797799997', decoded: false });
    assert.equal(res.body.offers[1].description, 'spike blinded');
  } finally { await lnd.close(); }
});

// The offer text becomes one segment of the decode URL, so only text with an offer's form is sent.
test('listOffers: does not put an entry that is not offer text into a decode URL', async () => {
  const lnd = await startFakeLnd({ 'GET /v2/invoices/offers': { offers: [{ ...LISTED_A, offer: 'lno1/../../v1/channels?x=1' }], last_index_offset: '1' } });
  try {
    const res = await run(listOffers, buildRequest(lnd));

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.offers[0].decoded, false);
    assert.deepEqual(lnd.seen.map((call) => call.path), ['/v2/invoices/offers']);
  } finally { await lnd.close(); }
});

test('listOffers: a node with offers switched off is answered 501 with what the node needs', async () => {
  const lnd = await startFakeLnd({ 'GET /v2/invoices/offers': OFFERS_OFF });
  try {
    const res = await run(listOffers, buildRequest(lnd));

    assert.equal(res.statusCode, 501);
    assert.equal(res.body.message, 'List Offers Error');
    assert.equal(res.body.code, 'OFFERS_DISABLED');
    assert.match(res.body.error, /switched off on this node/);
    assert.match(res.body.error, /protocol\.bolt12-offers/);
    assert.match(res.body.error, /db\.use-native-sql/);
  } finally { await lnd.close(); }
});

test('listOffers: an LND without the offer calls is answered 501 naming the version needed', async () => {
  const lnd = await startFakeLnd({});
  try {
    const res = await run(listOffers, buildRequest(lnd));

    assert.equal(res.statusCode, 501);
    assert.equal(res.body.code, 'OFFERS_UNSUPPORTED');
    assert.match(res.body.error, /LND 0\.22\.0 or later/);
  } finally { await lnd.close(); }
});

test('listOffers: a reply that is not an offers list is refused, not shown as no offers', async () => {
  const lnd = await startFakeLnd({ 'GET /v2/invoices/offers': { invoices: [] } });
  try {
    const res = await run(listOffers, buildRequest(lnd));

    assert.equal(res.statusCode, 502);
    assert.equal(res.body.message, 'List Offers Error');
  } finally { await lnd.close(); }
});

test('listOffers: another LND error keeps its status and message', async () => {
  const lnd = await startFakeLnd({ 'GET /v2/invoices/offers': { status: 500, body: { code: 2, message: 'database is locked', details: [] } } });
  try {
    const res = await run(listOffers, buildRequest(lnd));

    assert.equal(res.statusCode, 500);
    assert.equal(res.body.error, 'database is locked');
    assert.equal(res.body.code, undefined);
  } finally { await lnd.close(); }
});

// ---------------------------------------------------------------- create

const CREATED = { offer: OFFER_A, offer_hash: b64(HASH_A) };

test('createOffer: sends the offer to LND and answers it with its details', async () => {
  const lnd = await startFakeLnd({ 'POST /v2/invoices/createoffer': CREATED, ['GET /v2/invoices/decodeoffer/' + OFFER_A]: DECODED_A });
  try {
    const res = await run(createOffer, buildRequest(lnd, { body: { description: '  Coffee  ', amountMsat: 5000000, absoluteExpiry: 1900000000, quantityMax: 5, publicNodeId: true } }));

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.offer, OFFER_A);
    assert.equal(res.body.offer_hash, HASH_A);
    assert.equal(res.body.disabled, false);
    assert.equal(res.body.description, 'spike public');
    assert.equal(res.body.blinded, false);
    assert.equal(lnd.seen[0].macaroon, 'macaroon-test');
    // 64-bit numbers go to LND as strings.
    assert.deepEqual(JSON.parse(lnd.seen[0].body), { description: 'Coffee', amount_msat: '5000000', absolute_expiry: '1900000000', quantity_max: '5', public_node_id: true });
  } finally { await lnd.close(); }
});

test('createOffer: an offer with nothing set is a blinded offer for any amount', async () => {
  const lnd = await startFakeLnd({ 'POST /v2/invoices/createoffer': { offer: OFFER_B, offer_hash: b64(HASH_B) }, ['GET /v2/invoices/decodeoffer/' + OFFER_B]: DECODED_B });
  try {
    const res = await run(createOffer, buildRequest(lnd, { body: {} }));

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.blinded, true);
    assert.deepEqual(JSON.parse(lnd.seen[0].body), {});
  } finally { await lnd.close(); }
});

test('createOffer: a created offer whose details cannot be read is still answered as created', async () => {
  const lnd = await startFakeLnd({ 'POST /v2/invoices/createoffer': CREATED });
  try {
    const res = await run(createOffer, buildRequest(lnd, { body: { description: 'Coffee', amountMsat: 1000 } }));

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.offer, OFFER_A);
    assert.equal(res.body.offer_hash, HASH_A);
    assert.equal(res.body.decoded, false);
  } finally { await lnd.close(); }
});

for (const [name, body, expected] of [
  ['a description that is not text', { description: 5 }, /^description must be /],
  ['a description over 500 characters', { description: 'x'.repeat(501) }, /^description must be /],
  ['an amount as text', { description: 'Coffee', amountMsat: '5000' }, /^amountMsat must be /],
  ['a negative amount', { description: 'Coffee', amountMsat: -1 }, /^amountMsat must be /],
  ['a fractional amount', { description: 'Coffee', amountMsat: 1.5 }, /^amountMsat must be /],
  ['an amount past the bitcoin supply', { description: 'Coffee', amountMsat: 2100000000000000001 }, /^amountMsat must be /],
  ['an amount without a description', { amountMsat: 5000 }, /^description must be /],
  ['an expiry that is not a whole number of seconds', { absoluteExpiry: '1900000000' }, /^absoluteExpiry must be /],
  ['an expiry in the past', { absoluteExpiry: 1000 }, /^absoluteExpiry must be /],
  ['a negative quantity', { quantityMax: -1 }, /^quantityMax must be /],
  ['a publicNodeId that is not a boolean', { publicNodeId: 'false' }, /^publicNodeId must be /],
  ['a body that is a list', [], /^The request body must be /]
]) {
  test('createOffer: refuses ' + name + ' without calling LND', async () => {
    const lnd = await startFakeLnd({ 'POST /v2/invoices/createoffer': CREATED });
    try {
      const res = await run(createOffer, buildRequest(lnd, { body }));

      assert.equal(res.statusCode, 400);
      assert.match(res.body.message, expected);
      assert.equal(res.body.error, 'Invalid request body');
      assert.equal(lnd.seen.length, 0);
    } finally { await lnd.close(); }
  });
}

test('createOffer: LND\'s reason for refusing an offer is passed on', async () => {
  const reason = 'build offer paths: build message paths: could not find any routes to self for blinded message path construction';
  const lnd = await startFakeLnd({ 'POST /v2/invoices/createoffer': { status: 500, body: { code: 2, message: reason, details: [] } } });
  try {
    const res = await run(createOffer, buildRequest(lnd, { body: { description: 'Coffee', amountMsat: 1000 } }));

    assert.equal(res.statusCode, 500);
    assert.match(res.body.error, /could not find any routes to self/);
  } finally { await lnd.close(); }
});

test('createOffer: a reply without an offer is refused', async () => {
  const lnd = await startFakeLnd({ 'POST /v2/invoices/createoffer': {} });
  try {
    const res = await run(createOffer, buildRequest(lnd, { body: {} }));

    assert.equal(res.statusCode, 502);
    assert.equal(res.body.message, 'Create Offer Error');
  } finally { await lnd.close(); }
});

// ---------------------------------------------------------------- disable / enable

for (const [name, handler, path, disabled] of [
  ['disableOffer', disableOffer, '/v2/invoices/disableoffer', true],
  ['enableOffer', enableOffer, '/v2/invoices/enableoffer', false]
]) {
  test(name + ': sends the offer hash to LND as base64 and answers the offer\'s new state', async () => {
    const lnd = await startFakeLnd({ ['POST ' + path]: {} });
    try {
      const res = await run(handler, buildRequest(lnd, { body: { offerHash: '  ' + HASH_A.toUpperCase() + ' ' } }));

      assert.equal(res.statusCode, 200);
      assert.deepEqual(res.body, { offer_hash: HASH_A, disabled });
      assert.equal(lnd.seen.length, 1);
      assert.equal(lnd.seen[0].path, path);
      assert.equal(lnd.seen[0].macaroon, 'macaroon-test');
      assert.deepEqual(JSON.parse(lnd.seen[0].body), { offer_hash: b64(HASH_A) });
    } finally { await lnd.close(); }
  });

  for (const bad of [undefined, 5, '', 'abc', HASH_A + '00', HASH_A.slice(0, 63) + 'g', b64(HASH_A)]) {
    test(name + ': refuses the offer hash ' + JSON.stringify(bad) + ' without calling LND', async () => {
      const lnd = await startFakeLnd({ ['POST ' + path]: {} });
      try {
        const res = await run(handler, buildRequest(lnd, { body: { offerHash: bad } }));

        assert.equal(res.statusCode, 400);
        assert.equal(res.body.message, 'offerHash must be 64 hexadecimal characters');
        assert.equal(lnd.seen.length, 0);
      } finally { await lnd.close(); }
    });
  }

  test(name + ': LND\'s answer for an unknown offer is passed on', async () => {
    const lnd = await startFakeLnd({ ['POST ' + path]: { status: 404, body: { code: 5, message: 'offer not found', details: [] } } });
    try {
      const res = await run(handler, buildRequest(lnd, { body: { offerHash: HASH_A } }));

      assert.equal(res.statusCode, 404);
      assert.equal(res.body.error, 'offer not found');
    } finally { await lnd.close(); }
  });
}

// ---------------------------------------------------------------- routes

test('routes: the offers router serves list and create at its root, and disable and enable as POSTs', () => {
  const routes = lndOffersRoutes.stack.filter((layer) => layer.route).map((layer) => Object.keys(layer.route.methods)[0].toUpperCase() + ' ' + layer.route.path);
  assert.deepEqual(routes.sort(), ['GET /', 'POST /', 'POST /disable', 'POST /enable']);
  for (const layer of lndOffersRoutes.stack.filter((item) => item.route)) {
    assert.equal(layer.route.stack[0].name, 'isAuthenticated', layer.route.path + ' checks the session first');
  }
});
