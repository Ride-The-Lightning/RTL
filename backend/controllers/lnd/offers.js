import request from '../../utils/request.js';
import { Logger } from '../../utils/logger.js';
import { Common } from '../../utils/common.js';
const logger = Logger;
const common = Common;
// BOLT 12 offers, which LND can receive payments to from 0.22.0 (Invoices sub-server). LND's
// REST API gives bytes as base64 and 64-bit numbers as strings; the UI gets hashes and node ids
// as hex, like the rest of the LND screens.
const LIST_PAGE_SIZE = 100;
// A ceiling on the pages read for one list, so a node that never answers a short page cannot
// keep the request going.
const LIST_MAX_PAGES = 50;
// Decode calls for one list run this many at a time.
const DECODE_BATCH_SIZE = 10;
const MAX_DESCRIPTION_LENGTH = 500;
// The offer text becomes one segment of the decode URL. An offer is "lno1" and bech32 data.
const OFFER_TEXT = /^lno1[02-9ac-hj-np-z]+$/;
const OFFERS_DISABLED = 'BOLT 12 offers are switched off on this node. Start LND with protocol.bolt12-offers and db.use-native-sql to use them.';
const OFFERS_UNSUPPORTED = 'This node does not support BOLT 12 offers. LND 0.22.0 or later is needed.';
const toHex = (base64) => ((typeof base64 === 'string' && base64 !== '') ? Buffer.from(base64, 'base64').toString('hex') : '');
const isObject = (body) => !!body && typeof body === 'object' && !Array.isArray(body);
const isCount = (value) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const invalidBody = (res, message) => res.status(400).json({ message: message, error: 'Invalid request body' });
// LND before 0.22.0 has no offer routes (404 from its REST proxy), and 0.22.0 answers every
// offer call with a failed precondition while offers are off. Both get a 501 with a code the UI
// reads; any other error keeps LND's status and message.
const offersError = (req, res, errRes, errTitle) => {
    const lndMessage = (errRes && errRes.error && typeof errRes.error.message === 'string') ? errRes.error.message : '';
    const unsupported = errRes && errRes.statusCode === 404 && lndMessage === 'Not Found';
    const disabled = errRes && errRes.statusCode === 400 && lndMessage.startsWith('BOLT 12 offers are disabled');
    if (unsupported || disabled) {
        logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Offers', msg: errTitle, data: lndMessage });
        return res.status(501).json({ message: errTitle, error: disabled ? OFFERS_DISABLED : OFFERS_UNSUPPORTED, code: disabled ? 'OFFERS_DISABLED' : 'OFFERS_UNSUPPORTED' });
    }
    const err = common.handleError(errRes, 'Offers', errTitle, req.session.selectedNode);
    return res.status(err.statusCode).json({ message: err.message, error: err.error });
};
const invalidReply = (req, res, errTitle) => {
    const errMsg = 'The node gave an answer that is not a valid reply to this request.';
    logger.log({ selectedNode: req.session.selectedNode, level: 'ERROR', fileName: 'Offers', msg: errTitle, error: errMsg });
    return res.status(502).json({ message: errTitle, error: errMsg });
};
// What the UI shows for one offer: the stored entry, plus what only decoding the offer gives.
const offerView = (listed, decoded) => {
    const offer = {
        index: listed.index, offer: listed.offer, offer_hash: toHex(listed.offer_hash), disabled: listed.disabled === true, creation_date: listed.creation_date, decoded: isObject(decoded)
    };
    if (!offer.decoded) {
        return offer;
    }
    offer.description = typeof decoded.description === 'string' ? decoded.description : '';
    // LND leaves out what the offer does not set: no amount is an offer for any amount, no expiry
    // one that does not expire, and no maximum quantity one without quantities (0 is "unlimited").
    offer.amount_msat = decoded.amount ? String(decoded.amount) : '0';
    offer.absolute_expiry = decoded.absolute_expiry ? String(decoded.absolute_expiry) : '0';
    offer.quantity_max = (decoded.quantity_max === undefined || decoded.quantity_max === null) ? null : String(decoded.quantity_max);
    offer.issuer_id = toHex(decoded.offer_issuer_id);
    offer.blinded = Array.isArray(decoded.offer_paths) && decoded.offer_paths.length > 0;
    return offer;
};
// Never rejects: an offer that cannot be decoded is listed without its details.
const decodeOffer = (requestOptions, lnServerUrl, offer) => {
    if (typeof offer !== 'string' || !OFFER_TEXT.test(offer)) {
        return Promise.resolve(null);
    }
    return request({ ...requestOptions, url: lnServerUrl + '/v2/invoices/decodeoffer/' + offer }).then((decoded) => (isObject(decoded) ? decoded : null)).catch(() => null);
};
// The decode calls for one list, DECODE_BATCH_SIZE at a time and in the list's order.
const decodeOffers = (requestOptions, lnServerUrl, listed, views = []) => {
    if (views.length >= listed.length) {
        return Promise.resolve(views);
    }
    const batch = listed.slice(views.length, views.length + DECODE_BATCH_SIZE);
    return Promise.all(batch.map((entry) => decodeOffer(requestOptions, lnServerUrl, entry.offer))).then((decoded) => {
        batch.forEach((entry, idx) => views.push(offerView(entry, decoded[idx])));
        return decodeOffers(requestOptions, lnServerUrl, listed, views);
    });
};
// Every page of LND's list. Resolves with null for a reply that is not an offers list.
const fetchOffers = (requestOptions, lnServerUrl, offset = 0, page = 1, listed = []) => request({
    ...requestOptions, url: lnServerUrl + '/v2/invoices/offers', qs: { index_offset: offset, num_max_offers: LIST_PAGE_SIZE }
}).then((body) => {
    if (!isObject(body) || !Array.isArray(body.offers)) {
        return null;
    }
    listed.push(...body.offers.filter((entry) => isObject(entry)));
    const lastIndex = Number(body.last_index_offset);
    if (body.offers.length < LIST_PAGE_SIZE || page >= LIST_MAX_PAGES || !Number.isSafeInteger(lastIndex) || lastIndex <= offset) {
        return listed;
    }
    return fetchOffers(requestOptions, lnServerUrl, lastIndex, page + 1, listed);
});
export const listOffers = (req, res, next) => {
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Offers', msg: 'Getting Offers..' });
    const requestOptions = common.getOptions(req);
    if (requestOptions.error) {
        return res.status(requestOptions.statusCode).json({ message: requestOptions.message, error: requestOptions.error });
    }
    const lnServerUrl = req.session.selectedNode.settings.lnServerUrl;
    return fetchOffers(requestOptions, lnServerUrl).then((listed) => {
        if (listed === null) {
            return invalidReply(req, res, 'List Offers Error');
        }
        return decodeOffers(requestOptions, lnServerUrl, listed).then((offers) => {
            logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Offers', msg: 'Offers Received', data: offers });
            return res.status(200).json({ offers: offers });
        });
    }).catch((errRes) => offersError(req, res, errRes, 'List Offers Error'));
};
export const createOffer = (req, res, next) => {
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Offers', msg: 'Creating Offer..' });
    const requestOptions = common.getOptions(req);
    if (requestOptions.error) {
        return res.status(requestOptions.statusCode).json({ message: requestOptions.message, error: requestOptions.error });
    }
    if (!isObject(req.body)) {
        return invalidBody(res, 'The request body must be an object');
    }
    const { description, amountMsat, absoluteExpiry, quantityMax, publicNodeId } = req.body;
    const text = typeof description === 'string' ? description.trim() : '';
    if (description !== undefined && (typeof description !== 'string' || text.length > MAX_DESCRIPTION_LENGTH)) {
        return invalidBody(res, 'description must be text of at most ' + MAX_DESCRIPTION_LENGTH + ' characters');
    }
    if (amountMsat !== undefined && !isCount(amountMsat)) {
        return invalidBody(res, 'amountMsat must be a whole number of millisatoshis');
    }
    // LND refuses an amount without a description; said here in the request's own terms.
    if (amountMsat > 0 && text === '') {
        return invalidBody(res, 'description must be given for an offer with an amount');
    }
    if (absoluteExpiry !== undefined && (!isCount(absoluteExpiry) || (absoluteExpiry !== 0 && absoluteExpiry <= Math.floor(Date.now() / 1000)))) {
        return invalidBody(res, 'absoluteExpiry must be a time in the future, in seconds since 1970');
    }
    if (quantityMax !== undefined && !isCount(quantityMax)) {
        return invalidBody(res, 'quantityMax must be a whole number, 0 for no limit');
    }
    if (publicNodeId !== undefined && typeof publicNodeId !== 'boolean') {
        return invalidBody(res, 'publicNodeId must be true or false');
    }
    // Only what was asked for is sent: LND reads a missing field as "not set", which for the
    // maximum quantity differs from 0.
    const body = {};
    if (text !== '') {
        body.description = text;
    }
    if (amountMsat > 0) {
        body.amount_msat = String(amountMsat);
    }
    if (absoluteExpiry > 0) {
        body.absolute_expiry = String(absoluteExpiry);
    }
    if (quantityMax !== undefined) {
        body.quantity_max = String(quantityMax);
    }
    if (publicNodeId === true) {
        body.public_node_id = true;
    }
    const lnServerUrl = req.session.selectedNode.settings.lnServerUrl;
    return request.post({ ...requestOptions, url: lnServerUrl + '/v2/invoices/createoffer', body: body }).then((created) => {
        if (!isObject(created) || typeof created.offer !== 'string' || created.offer === '') {
            return invalidReply(req, res, 'Create Offer Error');
        }
        // The offer exists from here on, so a failed decode does not turn this into an error.
        return decodeOffer(requestOptions, lnServerUrl, created.offer).then((decoded) => {
            const offer = offerView({ offer: created.offer, offer_hash: created.offer_hash, disabled: false, creation_date: String(Math.floor(Date.now() / 1000)) }, decoded);
            logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Offers', msg: 'Offer Created', data: offer });
            return res.status(201).json(offer);
        });
    }).catch((errRes) => offersError(req, res, errRes, 'Create Offer Error'));
};
const setOfferDisabled = (req, res, disabled) => {
    const errTitle = disabled ? 'Disable Offer Error' : 'Enable Offer Error';
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Offers', msg: disabled ? 'Disabling Offer..' : 'Enabling Offer..' });
    const requestOptions = common.getOptions(req);
    if (requestOptions.error) {
        return res.status(requestOptions.statusCode).json({ message: requestOptions.message, error: requestOptions.error });
    }
    const offerHash = (req.body && typeof req.body.offerHash === 'string') ? req.body.offerHash.trim().toLowerCase() : '';
    if (!(/^[0-9a-f]{64}$/).test(offerHash)) {
        return invalidBody(res, 'offerHash must be 64 hexadecimal characters');
    }
    const url = req.session.selectedNode.settings.lnServerUrl + (disabled ? '/v2/invoices/disableoffer' : '/v2/invoices/enableoffer');
    // LND takes the hash as base64, and answers with an empty object.
    return request.post({ ...requestOptions, url: url, body: { offer_hash: Buffer.from(offerHash, 'hex').toString('base64') } }).then(() => {
        logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Offers', msg: disabled ? 'Offer Disabled' : 'Offer Enabled', data: offerHash });
        return res.status(200).json({ offer_hash: offerHash, disabled: disabled });
    }).catch((errRes) => offersError(req, res, errRes, errTitle));
};
export const disableOffer = (req, res, next) => setOfferDisabled(req, res, true);
export const enableOffer = (req, res, next) => setOfferDisabled(req, res, false);
