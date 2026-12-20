import request from '../../utils/request.js';
import { Logger } from '../../utils/logger.js';
import { Common } from '../../utils/common.js';
const logger = Logger;
const common = Common;
// Every handler builds its own options from the session's selected node (#1714). They used
// to live in one module-level object set by loopInfo, so a request made while another node
// was selected went to the first node's Loop server with its macaroon, and the missing-URL
// guard checked `options.url`, a key setSwapServerOptions never sets.
const swapOptions = (req, res, errTitle) => {
    const options = common.setSwapServerOptions(req);
    if (!options.baseUrl) {
        const errMsg = 'Loop Server URL is missing in the configuration.';
        const err = common.handleError({ statusCode: 500, message: errTitle, error: errMsg }, 'Loop', errMsg, req.session.selectedNode);
        res.status(err.statusCode).json({ message: err.message, error: err.error });
        return null;
    }
    return options;
};
// A 2xx from swapServerUrl is not proof that loopd answered. Pointed at anything else that says
// 200 (the report in #660 was Lightning Terminal's web UI), the body used to be passed on as
// Loop data, and Loop Out / Loop In answered 201 for a swap that never started. A reply counts
// only if it is a JSON object carrying the fields the call depends on.
const isLoopReply = (body, fields) => !!body && typeof body === 'object' && !Array.isArray(body) &&
    fields.every((field) => body[field] !== undefined && body[field] !== null);
const INFO_FIELDS = ['version'];
const TERMS_FIELDS = ['min_swap_amount', 'max_swap_amount'];
const QUOTE_FIELDS = ['swap_fee_sat'];
const SWAP_FIELDS = ['state'];
// looprpc deprecates the string id in favour of id_bytes, the field the UI reads; either one
// identifies a swap, so a loopd that stops sending id is still recognised.
const isLoopSwap = (body, fields = []) => isLoopReply(body, fields) && (isLoopReply(body, ['id_bytes']) || isLoopReply(body, ['id']));
// swapMayHaveStarted: Loop Out and Loop In check the reply after loopd was asked to start the
// swap, so an unrecognised 2xx there does not mean nothing happened. A blind retry could start
// a second swap.
// The rejected body goes to the server log, never to the client: after a Loop Out or Loop In it
// may be the only record of a swap that did start, and it tells a changed loopd reply apart from
// a wrong address. Capped, because it can be a whole HTML page.
const describeReply = (body) => {
    let text;
    try {
        text = typeof body === 'string' ? body : JSON.stringify(body);
    }
    catch (err) {
        text = undefined;
    }
    if (text === undefined) {
        text = String(body);
    }
    return text.length > 1000 ? text.substring(0, 1000) + '... (' + text.length + ' characters)' : text;
};
const invalidLoopReply = (req, res, errTitle, body, swapMayHaveStarted = false) => {
    // Worded without identifiers or acronyms: the UI title-cases error text word by word.
    const errMsg = swapMayHaveStarted ?
        'The address configured for Loop did not answer like a Loop server, but the swap may have started. Check the swap history before trying again, and check that the address points at loopd, port 8081 by default.' :
        'The address configured for Loop did not answer like a Loop server. Check that it points at loopd, port 8081 by default, and not at another service.';
    logger.log({ selectedNode: req.session.selectedNode, level: 'ERROR', fileName: 'Loop', msg: errTitle, error: errMsg + ' (swapServerUrl: ' + req.session.selectedNode.settings.swapServerUrl + ', reply: ' + describeReply(body) + ')' });
    return res.status(502).json({ message: errTitle, error: errMsg });
};
// Query for the four quote endpoints: conf_target defaults to 2 as before, and
// swap_publication_deadline is sent only when the caller supplied one, so the Loop
// server applies its own default instead of receiving the string "undefined" (#1698).
const quoteQuery = (req, res) => {
    const targetConf = common.parseQueryInt(req.query.targetConf);
    const deadline = common.parseQueryInt(req.query.swapPublicationDeadline);
    if (targetConf === null) {
        common.invalidQueryParam(res, 'targetConf', 'a non-negative integer');
        return null;
    }
    if (deadline === null) {
        common.invalidQueryParam(res, 'swapPublicationDeadline', 'a non-negative integer');
        return null;
    }
    const qs = { conf_target: targetConf || 2 };
    if (deadline !== undefined) {
        qs.swap_publication_deadline = deadline;
    }
    return qs;
};
const quoteAmount = (req, res) => {
    const amount = common.parseQueryInt(req.params.amount);
    if (amount === undefined || amount === null) {
        common.invalidQueryParam(res, 'amount', 'a non-negative integer');
        return null;
    }
    return amount;
};
// Easy Autoloop. loopd keeps one set of liquidity parameters, and those cover more than the
// screen shows: threshold rules, per-category fee limits, the destination address and so on.
// Only the fields below are read for the UI or changed by it.
const PARAMS_FIELDS = ['autoloop_budget_sat', 'autoloop_budget_refresh_period_sec', 'fee_ppm'];
const EASY_FIELDS = ['easy_autoloop', 'easy_autoloop_local_target_sat'];
const FEE_CATEGORY_FIELDS = ['max_swap_fee_ppm', 'max_routing_fee_ppm', 'max_prepay_routing_fee_ppm', 'max_prepay_sat', 'max_miner_fee_sat'];
const MAX_FEE_PPM = 1000000;
const autoloopView = (params) => ({
    easy_autoloop: params.easy_autoloop === true,
    easy_autoloop_local_target_sat: params.easy_autoloop_local_target_sat,
    autoloop_budget_sat: params.autoloop_budget_sat,
    autoloop_budget_refresh_period_sec: params.autoloop_budget_refresh_period_sec,
    fee_ppm: params.fee_ppm,
    // loopd takes either one overall fee limit (fee_ppm) or a limit per category, never both.
    fee_categories_set: FEE_CATEGORY_FIELDS.some((field) => !!params[field] && +params[field] !== 0),
    autoloop: params.autoloop === true,
    rules_count: Array.isArray(params.rules) ? params.rules.length : 0
});
// Answers the client and returns false unless `params` is a set of liquidity parameters from a
// loopd that has Easy Autoloop.
const checkLiquidityParams = (req, res, errTitle, params) => {
    if (!isLoopReply(params, PARAMS_FIELDS)) {
        invalidLoopReply(req, res, errTitle, params);
        return false;
    }
    if (!isLoopReply(params, EASY_FIELDS)) {
        const errMsg = 'The connected Loop daemon does not support Easy Autoloop. Upgrade it to use this screen.';
        logger.log({ selectedNode: req.session.selectedNode, level: 'ERROR', fileName: 'Loop', msg: errTitle, error: errMsg });
        res.status(501).json({ message: errTitle, error: errMsg });
        return false;
    }
    return true;
};
export const autoloop = (req, res, next) => {
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Getting Autoloop Settings..' });
    const options = swapOptions(req, res, 'Get Autoloop Settings Error');
    if (!options) {
        return;
    }
    options.uri = '/v1/liquidity/params';
    request(options).then((params) => {
        if (!checkLiquidityParams(req, res, 'Get Autoloop Settings Error', params)) {
            return;
        }
        logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Autoloop Settings Received', data: params });
        res.status(200).json(autoloopView(params));
    }).catch((errRes) => {
        const err = common.handleError(errRes, 'Loop', 'Get Autoloop Settings Error', req.session.selectedNode);
        return res.status(err.statusCode).json({ message: err.message, error: err.error });
    });
};
// loopd has accepted the save by the time the settings are read back, so they are in force
// whether that read fails or answers something unreadable. It is not answered as a failed save:
// the operator would be left believing nothing changed.
const savedButNotReadBack = (req, res, errTitle, detail) => {
    const errMsg = 'The settings were sent, but they could not be read back from Loop. Reload this screen to see what is saved.';
    logger.log({ selectedNode: req.session.selectedNode, level: 'ERROR', fileName: 'Loop', msg: errTitle, error: errMsg + ' (' + detail + ')' });
    return res.status(502).json({ message: errTitle, error: errMsg });
};
// A whole number of at least `min` sent as a JSON number. Strings are refused: the values decide
// how much loopd may spend unattended, so nothing is coerced.
const isCount = (value, min, max = Number.MAX_SAFE_INTEGER) => typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
const invalidAutoloopField = (res, name, expected) => res.status(400).json({ message: name + ' must be ' + expected, error: 'Invalid request body' });
export const updateAutoloop = (req, res, next) => {
    const { easyAutoloop, localTargetSat, budgetSat, budgetRefreshPeriodSec, feePpm } = req.body || {};
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Updating Autoloop Settings..' });
    if (typeof easyAutoloop !== 'boolean') {
        return invalidAutoloopField(res, 'easyAutoloop', 'true or false');
    }
    // Switching on needs the target, the budget and its period stated in the same request, so that
    // what was confirmed on screen is what is saved. Switching off may leave them out.
    const needed = (value) => (easyAutoloop || value !== undefined);
    if (needed(localTargetSat) && !isCount(localTargetSat, 1)) {
        return invalidAutoloopField(res, 'localTargetSat', 'a whole number of Sats greater than zero');
    }
    if (needed(budgetSat) && !isCount(budgetSat, 1)) {
        return invalidAutoloopField(res, 'budgetSat', 'a whole number of Sats greater than zero');
    }
    if (needed(budgetRefreshPeriodSec) && !isCount(budgetRefreshPeriodSec, 1)) {
        return invalidAutoloopField(res, 'budgetRefreshPeriodSec', 'a whole number of seconds greater than zero');
    }
    if (feePpm !== undefined && !isCount(feePpm, 1, MAX_FEE_PPM)) {
        return invalidAutoloopField(res, 'feePpm', 'a whole number from 1 to ' + MAX_FEE_PPM);
    }
    const options = swapOptions(req, res, 'Update Autoloop Settings Error');
    if (!options) {
        return;
    }
    options.uri = '/v1/liquidity/params';
    // loopd replaces the whole set on save, so the current set is read first and sent back with
    // only these fields changed. Rules and limits set elsewhere stay as they are.
    request({ ...options }).then((params) => {
        if (!checkLiquidityParams(req, res, 'Update Autoloop Settings Error', params)) {
            return null;
        }
        // loopd dispatches Easy Autoloop swaps only while its general autoloop switch is on too, so
        // switching on sets both. With that switch on and Easy Autoloop off, loopd acts on its
        // threshold rules instead, so switching Easy Autoloop off clears both; when it was not on
        // in the first place the general switch is not this screen's to change.
        const parameters = { ...params, easy_autoloop: easyAutoloop };
        if (easyAutoloop) {
            parameters.autoloop = true;
        }
        else if (params.easy_autoloop === true) {
            parameters.autoloop = false;
        }
        if (localTargetSat !== undefined) {
            parameters.easy_autoloop_local_target_sat = String(localTargetSat);
        }
        if (budgetSat !== undefined) {
            parameters.autoloop_budget_sat = String(budgetSat);
        }
        if (budgetRefreshPeriodSec !== undefined) {
            parameters.autoloop_budget_refresh_period_sec = String(budgetRefreshPeriodSec);
        }
        if (feePpm !== undefined) {
            parameters.fee_ppm = String(feePpm);
        }
        logger.log({ selectedNode: req.session.selectedNode, level: 'DEBUG', fileName: 'Loop', msg: 'Autoloop Settings Body', data: parameters });
        // A failure of the save itself goes to the catch at the end; the read after it has its own.
        return request.post({ ...options, body: { parameters } }).then(() => request({ ...options }).then((saved) => {
            if (!isLoopReply(saved, PARAMS_FIELDS.concat(EASY_FIELDS))) {
                return savedButNotReadBack(req, res, 'Update Autoloop Settings Error', 'reply: ' + describeReply(saved));
            }
            logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Autoloop Settings Updated', data: saved });
            return res.status(200).json(autoloopView(saved));
        }).catch((readErr) => savedButNotReadBack(req, res, 'Update Autoloop Settings Error', 'error: ' + describeReply(readErr?.message || readErr?.statusCode || 'no error message'))));
    }).catch((errRes) => {
        const err = common.handleError(errRes, 'Loop', 'Update Autoloop Settings Error', req.session.selectedNode);
        return res.status(err.statusCode).json({ message: err.message, error: err.error });
    });
};
export const loopOut = (req, res, next) => {
    const { amount, targetConf, swapRoutingFee, minerFee, prepayRoutingFee, prepayAmt, swapFee, swapPublicationDeadline, chanId, destAddress } = req.body;
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Looping Out..' });
    const options = swapOptions(req, res, 'Loop Out Error');
    if (!options) {
        return;
    }
    options.uri = '/v1/loop/out';
    options.body = {
        amt: amount,
        sweep_conf_target: targetConf,
        max_swap_routing_fee: swapRoutingFee,
        max_miner_fee: minerFee,
        max_prepay_routing_fee: prepayRoutingFee,
        max_prepay_amt: prepayAmt,
        max_swap_fee: swapFee,
        swap_publication_deadline: swapPublicationDeadline,
        initiator: 'RTL'
    };
    if (chanId !== '') {
        options.body['loop_out_channel'] = chanId;
    }
    if (destAddress !== '') {
        options.body['dest'] = destAddress;
    }
    logger.log({ selectedNode: req.session.selectedNode, level: 'DEBUG', fileName: 'Loop', msg: 'Loop Out Body', data: options.body });
    request.post(options).then((loopOutRes) => {
        if (!isLoopSwap(loopOutRes)) {
            return invalidLoopReply(req, res, 'Loop Out Error', loopOutRes, true);
        }
        logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Looped Out', data: loopOutRes });
        res.status(201).json(loopOutRes);
    }).catch((errRes) => {
        const err = common.handleError(errRes, 'Loop', 'Loop Out Error', req.session.selectedNode);
        return res.status(err.statusCode).json({ message: err.message, error: err.error });
    });
};
export const loopOutTerms = (req, res, next) => {
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Getting Loop Out Terms..' });
    const options = swapOptions(req, res, 'Loop Out Terms Error');
    if (!options) {
        return;
    }
    options.uri = '/v1/loop/out/terms';
    request(options).then((body) => {
        if (!isLoopReply(body, TERMS_FIELDS)) {
            return invalidLoopReply(req, res, 'Loop Out Terms Error', body);
        }
        logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Loop Out Terms Received', data: body });
        res.status(200).json(body);
    }).catch((errRes) => {
        const err = common.handleError(errRes, 'Loop', 'Loop Out Terms Error', req.session.selectedNode);
        return res.status(err.statusCode).json({ message: err.message, error: err.error });
    });
};
export const loopOutQuote = (req, res, next) => {
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Getting Loop Out Quotes..' });
    const options = swapOptions(req, res, 'Loop Out Quotes Error');
    if (!options) {
        return;
    }
    const qs = quoteQuery(req, res);
    if (qs === null) {
        return;
    }
    const amount = quoteAmount(req, res);
    if (amount === null) {
        return;
    }
    const quoteOptions = { ...options, uri: '/v1/loop/out/quote/' + amount, qs };
    logger.log({ selectedNode: req.session.selectedNode, level: 'DEBUG', fileName: 'Loop', msg: 'Loop Out Quote URL', data: { uri: quoteOptions.uri, qs } });
    request(quoteOptions).then((quoteRes) => {
        if (!isLoopReply(quoteRes, QUOTE_FIELDS)) {
            return invalidLoopReply(req, res, 'Loop Out Quotes Error', quoteRes);
        }
        quoteRes.amount = amount;
        quoteRes.swap_payment_dest = quoteRes.swap_payment_dest ? Buffer.from(quoteRes.swap_payment_dest, 'base64').toString('hex') : '';
        logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Loop Out Quote Received', data: quoteRes });
        res.status(200).json(quoteRes);
    }).catch((errRes) => {
        const err = common.handleError(errRes, 'Loop', 'Loop Out Quotes Error', req.session.selectedNode);
        return res.status(err.statusCode).json({ message: err.message, error: err.error });
    });
};
export const loopOutTermsAndQuotes = (req, res, next) => {
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Getting Loop Out Terms & Quotes..' });
    const options = swapOptions(req, res, 'Loop Out Terms & Quotes Error');
    if (!options) {
        return;
    }
    const qs = quoteQuery(req, res);
    if (qs === null) {
        return;
    }
    options.uri = '/v1/loop/out/terms';
    request(options).then((terms) => {
        if (!isLoopReply(terms, TERMS_FIELDS)) {
            return invalidLoopReply(req, res, 'Loop Out Terms & Quotes Error', terms);
        }
        logger.log({ selectedNode: req.session.selectedNode, level: 'DEBUG', fileName: 'Loop', msg: 'Loop Out Terms Received', data: terms });
        const options1 = { ...options, uri: '/v1/loop/out/quote/' + terms.min_swap_amount, qs };
        const options2 = { ...options, uri: '/v1/loop/out/quote/' + terms.max_swap_amount, qs };
        logger.log({ selectedNode: req.session.selectedNode, level: 'DEBUG', fileName: 'Loop', msg: 'Loop Out Min Quote Options', data: { uri: options1.uri, qs } });
        logger.log({ selectedNode: req.session.selectedNode, level: 'DEBUG', fileName: 'Loop', msg: 'Loop Out Max Quote Options', data: { uri: options2.uri, qs } });
        return Promise.all([request(options1), request(options2)]).then((values) => {
            if (!values.every((quote) => isLoopReply(quote, QUOTE_FIELDS))) {
                return invalidLoopReply(req, res, 'Loop Out Terms & Quotes Error', values);
            }
            values[0].amount = +terms.min_swap_amount;
            values[1].amount = +terms.max_swap_amount;
            values[0].swap_payment_dest = values[0].swap_payment_dest ? Buffer.from(values[0].swap_payment_dest, 'base64').toString('hex') : '';
            values[1].swap_payment_dest = values[1].swap_payment_dest ? Buffer.from(values[1].swap_payment_dest, 'base64').toString('hex') : '';
            logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Loop Out Quotes 1 Received', data: values[0] });
            logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Loop Out Quotes 2 Received', data: values[1] });
            res.status(200).json(values);
        }).catch((errRes) => {
            const err = common.handleError(errRes, 'Loop', 'Loop Out Terms & Quotes Error', req.session.selectedNode);
            return res.status(err.statusCode).json({ message: err.message, error: err.error });
        });
    }).catch((errRes) => {
        const err = common.handleError(errRes, 'Loop', 'Loop Out Terms & Quotes Error', req.session.selectedNode);
        return res.status(err.statusCode).json({ message: err.message, error: err.error });
    });
};
export const loopIn = (req, res, next) => {
    const { amount, swapFee, minerFee } = req.body;
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Looping In..' });
    const options = swapOptions(req, res, 'Loop In Error');
    if (!options) {
        return;
    }
    options.uri = '/v1/loop/in';
    options.body = {
        amt: amount,
        max_swap_fee: swapFee,
        max_miner_fee: minerFee,
        initiator: 'RTL'
    };
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Loop In Body', data: options.body });
    request.post(options).then((body) => {
        if (!isLoopSwap(body)) {
            return invalidLoopReply(req, res, 'Loop In Error', body, true);
        }
        logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Looped In', data: body });
        res.status(201).json(body);
    }).catch((errRes) => {
        const err = common.handleError(errRes, 'Loop', 'Loop In Error', req.session.selectedNode);
        return res.status(err.statusCode).json({ message: err.message, error: err.error });
    });
};
export const loopInTerms = (req, res, next) => {
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Getting Loop In Terms..' });
    const options = swapOptions(req, res, 'Loop In Terms Error');
    if (!options) {
        return;
    }
    options.uri = '/v1/loop/in/terms';
    request(options).then((body) => {
        if (!isLoopReply(body, TERMS_FIELDS)) {
            return invalidLoopReply(req, res, 'Loop In Terms Error', body);
        }
        logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Loop In Terms Received', data: body });
        res.status(200).json(body);
    }).catch((errRes) => {
        const err = common.handleError(errRes, 'Loop', 'Loop In Terms Error', req.session.selectedNode);
        return res.status(err.statusCode).json({ message: err.message, error: err.error });
    });
};
export const loopInQuote = (req, res, next) => {
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Getting Loop In Quotes..' });
    const options = swapOptions(req, res, 'Loop In Quote Error');
    if (!options) {
        return;
    }
    const qs = quoteQuery(req, res);
    if (qs === null) {
        return;
    }
    const amount = quoteAmount(req, res);
    if (amount === null) {
        return;
    }
    const quoteOptions = { ...options, uri: '/v1/loop/in/quote/' + amount, qs };
    logger.log({ selectedNode: req.session.selectedNode, level: 'DEBUG', fileName: 'Loop', msg: 'Loop In Quote Options', data: { uri: quoteOptions.uri, qs } });
    request(quoteOptions).then((body) => {
        if (!isLoopReply(body, QUOTE_FIELDS)) {
            return invalidLoopReply(req, res, 'Loop In Quote Error', body);
        }
        body.amount = amount;
        body.swap_payment_dest = body.swap_payment_dest ? Buffer.from(body.swap_payment_dest, 'base64').toString('hex') : '';
        logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Loop In Qoutes Received', data: body });
        res.status(200).json(body);
    }).catch((errRes) => {
        const err = common.handleError(errRes, 'Loop', 'Loop In Quote Error', req.session.selectedNode);
        return res.status(err.statusCode).json({ message: err.message, error: err.error });
    });
};
export const loopInTermsAndQuotes = (req, res, next) => {
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Getting Loop In Terms & Quotes..' });
    const options = swapOptions(req, res, 'Loop In Terms & Quotes Error');
    if (!options) {
        return;
    }
    const qs = quoteQuery(req, res);
    if (qs === null) {
        return;
    }
    options.uri = '/v1/loop/in/terms';
    request(options).then((terms) => {
        if (!isLoopReply(terms, TERMS_FIELDS)) {
            return invalidLoopReply(req, res, 'Loop In Terms & Quotes Error', terms);
        }
        logger.log({ selectedNode: req.session.selectedNode, level: 'DEBUG', fileName: 'Loop', msg: 'Loop In Terms Received', data: terms });
        const options1 = { ...options, uri: '/v1/loop/in/quote/' + terms.min_swap_amount, qs };
        const options2 = { ...options, uri: '/v1/loop/in/quote/' + terms.max_swap_amount, qs };
        logger.log({ selectedNode: req.session.selectedNode, level: 'DEBUG', fileName: 'Loop', msg: 'Loop In Min Quote Options', data: { uri: options1.uri, qs } });
        logger.log({ selectedNode: req.session.selectedNode, level: 'DEBUG', fileName: 'Loop', msg: 'Loop In Max Quote Options', data: { uri: options2.uri, qs } });
        return Promise.all([request(options1), request(options2)]).then((values) => {
            if (!values.every((quote) => isLoopReply(quote, QUOTE_FIELDS))) {
                return invalidLoopReply(req, res, 'Loop In Terms & Quotes Error', values);
            }
            values[0].amount = +terms.min_swap_amount;
            values[1].amount = +terms.max_swap_amount;
            values[0].swap_payment_dest = values[0].swap_payment_dest ? Buffer.from(values[0].swap_payment_dest, 'base64').toString('hex') : '';
            values[1].swap_payment_dest = values[1].swap_payment_dest ? Buffer.from(values[1].swap_payment_dest, 'base64').toString('hex') : '';
            logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Loop In Quotes 1 Received', data: values[0] });
            logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Loop In Quotes 2 Received', data: values[1] });
            res.status(200).json(values);
        }).catch((errRes) => {
            const err = common.handleError(errRes, 'Loop', 'Loop In Terms & Quotes Error', req.session.selectedNode);
            return res.status(err.statusCode).json({ message: err.message, error: err.error });
        });
    }).catch((errRes) => {
        const err = common.handleError(errRes, 'Loop', 'Loop In Terms & Quotes Error', req.session.selectedNode);
        return res.status(err.statusCode).json({ message: err.message, error: err.error });
    });
};
export const swaps = (req, res, next) => {
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Getting List Swaps..' });
    const options = swapOptions(req, res, 'List Swaps Error');
    if (!options) {
        return;
    }
    options.uri = '/v1/loop/swaps';
    request(options).then((body) => {
        if (!isLoopReply(body, ['swaps']) || !Array.isArray(body.swaps)) {
            return invalidLoopReply(req, res, 'List Swaps Error', body);
        }
        logger.log({ selectedNode: req.session.selectedNode, level: 'DEBUG', fileName: 'Loop', msg: 'Loop Swaps Received', data: body });
        res.status(200).json(body.swaps);
    }).catch((errRes) => {
        const err = common.handleError(errRes, 'Loop', 'List Swaps Error', req.session.selectedNode);
        return res.status(err.statusCode).json({ message: err.message, error: err.error });
    });
};
export const swap = (req, res, next) => {
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Getting Swap Information..' });
    const options = swapOptions(req, res, 'Get Swap Error');
    if (!options) {
        return;
    }
    // Loop's REST route decodes the id as base64 bytes, and the swaps view sends the 32-byte swap
    // hash as URL-safe base64; anything else is refused before it can reach the upstream path
    // (Express has already percent-decoded it).
    if (typeof req.params.id !== 'string' || !(/^[A-Za-z0-9_-]{43}=?$/).test(req.params.id)) {
        return common.invalidQueryParam(res, 'id', 'a URL-safe base64 swap hash');
    }
    options.uri = '/v1/loop/swap/' + req.params.id;
    request(options).then((body) => {
        if (!isLoopSwap(body, SWAP_FIELDS)) {
            return invalidLoopReply(req, res, 'Get Swap Error', body);
        }
        logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Loop Swap Information Received', data: body });
        res.status(200).json(body);
    }).catch((errRes) => {
        const err = common.handleError(errRes, 'Loop', 'Get Swap Error', req.session.selectedNode);
        return res.status(err.statusCode).json({ message: err.message, error: err.error });
    });
};
export const loopInfo = (req, res, next) => {
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Getting Loop Information..' });
    const options = swapOptions(req, res, 'Get Loop Info Error');
    if (!options) {
        return;
    }
    options.uri = '/v1/loop/info';
    request(options).then((body) => {
        if (!isLoopReply(body, INFO_FIELDS)) {
            return invalidLoopReply(req, res, 'Get Loop Info Error', body);
        }
        logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Loop', msg: 'Loop Information Received', data: body });
        res.status(200).json(body);
    }).catch((errRes) => {
        const err = common.handleError(errRes, 'Loop', 'Get Loop Info Error', req.session.selectedNode);
        return res.status(err.statusCode).json({ message: err.message, error: err.error });
    });
};
