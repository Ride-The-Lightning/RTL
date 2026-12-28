import request from '../../utils/request.js';
import { Logger, LoggerService } from '../../utils/logger.js';
import { Common, CommonService } from '../../utils/common.js';
import { SelectedNode } from '../../models/config.model.js';

let options = null;
const logger: LoggerService = Logger;
const common: CommonService = Common;

// BOLT 11 payment requests are bech32, so letters and digits are all one can hold.
const parsePayRequest = (payRequest) => common.parsePathParam(payRequest, /^[a-zA-Z0-9]+$/);

export const decodePaymentFromPaymentRequest = (selNode: SelectedNode, payment, requestOptions) => {
  // Same empty result a failed decode gives, without asking the node.
  const payRequest = parsePayRequest(payment);
  if (payRequest === null) { return Promise.resolve(); }
  requestOptions.url = selNode.settings.lnServerUrl + '/v1/payreq/' + payRequest;
  return request(requestOptions).then((res) => {
    logger.log({ selectedNode: selNode, level: 'DEBUG', fileName: 'PayReq', msg: 'Description Received', data: res.description });
    return res;
  }).catch((err) => { });
};

export const decodePayment = (req, res, next) => {
  logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'PayRequest', msg: 'Decoding Payment..' });
  options = common.getOptions(req);
  if (options.error) { return res.status(options.statusCode).json({ message: options.message, error: options.error }); }
  const payRequest = parsePayRequest(req.params.payRequest);
  if (payRequest === null) { return common.invalidQueryParam(res, 'payRequest', 'a BOLT 11 payment request'); }
  options.url = req.session.selectedNode.settings.lnServerUrl + '/v1/payreq/' + payRequest;
  request(options).then((body) => {
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'PayRequest', msg: 'Payment Decoded', data: body });
    res.status(200).json(body);
  }).catch((errRes) => {
    const err = common.handleError(errRes, 'PayRequest', 'Decode Payment Error', req.session.selectedNode);
    return res.status(err.statusCode).json({ message: err.message, error: err.error });
  });
};

export const decodePayments = (req, res, next) => {
  const { payments } = req.body;
  logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'PayRequest', msg: 'Decoding Payments List..' });
  options = common.getOptions(req);
  if (options.error) { return res.status(options.statusCode).json({ message: options.message, error: options.error }); }
  if (payments) {
    if (typeof payments !== 'string') { return common.invalidQueryParam(res, 'payments', 'a comma-separated list of payment requests'); }
    const paymentsArr = payments.split(',');
    // One LND call per entry, at most 20 at a time. The queued calls run after other requests
    // may have replaced the module-level options, so each gets a copy of this request's own.
    const selNode = req.session.selectedNode;
    const { qs: _qs, ...requestOptions } = options;
    const decodeTasks = paymentsArr.map((payment) => () => decodePaymentFromPaymentRequest(selNode, payment, { ...requestOptions }));
    return common.runWithConcurrencyLimit(decodeTasks, 20, (values) => {
      // Guard the response-send: the limiter invokes this outside any surrounding .catch.
      try {
        logger.log({ selectedNode: selNode, level: 'INFO', fileName: 'PayRequest', msg: 'Payment List Decoded', data: values });
        res.status(200).json(values);
      } catch (e) {
        const err = common.handleError(e, 'PayRequest', 'Decode Payments Error', selNode);
        if (!res.headersSent) { res.status(err.statusCode).json({ message: err.message, error: err.error }); }
      }
    });
  } else {
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'PayRequest', msg: 'Empty Payment List Decoded' });
    return res.status(200).json([]);
  }
};

export const getPayments = (req, res, next) => {
  logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Payments', msg: 'Getting Payments List..' });
  options = common.getOptions(req);
  if (options.error) {
    return res.status(options.statusCode).json({ message: options.message, error: options.error });
  }
  const qs: Record<string, any> = {};
  if (req.query.max_payments !== undefined) {
    const raw = typeof req.query.max_payments === 'string' ? req.query.max_payments.trim() : '';
    if (raw === '' || !(/^\d+$/).test(raw)) {
      logger.log({ selectedNode: req.session.selectedNode, level: 'WARN', fileName: 'Payments', msg: 'Invalid max_payments query param' });
      return res.status(400).json({ message: 'max_payments must be a non-negative integer', error: 'Invalid query parameter' });
    }
    const num = Number(raw);
    if (!Number.isSafeInteger(num)) {
      logger.log({ selectedNode: req.session.selectedNode, level: 'WARN', fileName: 'Payments', msg: 'max_payments exceeds safe integer range' });
      return res.status(400).json({ message: 'max_payments exceeds maximum safe integer', error: 'Invalid query parameter' });
    }
    qs.max_payments = num === 0 ? 100 : num;
  } else {
    qs.max_payments = 100;
  }
  if (req.query.index_offset !== undefined) {
    const raw = typeof req.query.index_offset === 'string' ? req.query.index_offset.trim() : '';
    if (raw === '' || !(/^\d+$/).test(raw)) {
      logger.log({ selectedNode: req.session.selectedNode, level: 'WARN', fileName: 'Payments', msg: 'Invalid index_offset query param' });
      return res.status(400).json({ message: 'index_offset must be a non-negative integer', error: 'Invalid query parameter' });
    }
    const num = Number(raw);
    if (!Number.isSafeInteger(num)) {
      logger.log({ selectedNode: req.session.selectedNode, level: 'WARN', fileName: 'Payments', msg: 'index_offset exceeds safe integer range' });
      return res.status(400).json({ message: 'index_offset exceeds maximum safe integer', error: 'Invalid query parameter' });
    }
    qs.index_offset = num;
  }
  if (req.query.reversed !== undefined) {
    const raw = typeof req.query.reversed === 'string' ? req.query.reversed.trim().toLowerCase() : '';
    if (raw !== 'true' && raw !== 'false' && raw !== '1' && raw !== '0' && raw !== 't' && raw !== 'f') {
      logger.log({ selectedNode: req.session.selectedNode, level: 'WARN', fileName: 'Payments', msg: 'Invalid reversed query param' });
      return res.status(400).json({ message: 'reversed must be a boolean', error: 'Invalid query parameter' });
    }
    qs.reversed = raw === 'true' || raw === '1' || raw === 't';
  }
  request({ ...options, url: req.session.selectedNode.settings.lnServerUrl + '/v1/payments', qs }).then((body) => {
    logger.log({ selectedNode: req.session.selectedNode, level: 'DEBUG', fileName: 'Payments', msg: 'Payment List Received', data: body });
    res.status(200).json(body);
  }).catch((errRes) => {
    const err = common.handleError(errRes, 'Payments', 'List Payments Error', req.session.selectedNode);
    return res.status(err.statusCode).json({ message: err.message, error: err.error });
  });
};

export const getAllLightningTransactions = (req, res, next) => {
  logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Payments', msg: 'Getting All Lightning Transactions..' });
  const options1 = JSON.parse(JSON.stringify(common.getOptions(req)));
  const options2 = JSON.parse(JSON.stringify(common.getOptions(req)));
  // options1.url = req.session.selectedNode.settings.lnServerUrl + '/v1/payments?max_payments=100000&index_offset=0&reversed=true';
  options2.url = req.session.selectedNode.settings.lnServerUrl + '/v1/invoices?num_max_invoices=100000&index_offset=0&reversed=true';
  logger.log({ selectedNode: req.session.selectedNode, level: 'DEBUG', fileName: 'Payments', msg: 'All Payments Options', data: options1.url });
  logger.log({ selectedNode: req.session.selectedNode, level: 'DEBUG', fileName: 'Payments', msg: 'All Invoices Options', data: options2.url });
  // return Promise.all([request(options1), request(options2)]).then((values) => {
  return Promise.all([{ payments: [] }, request(options2)]).then((values) => {
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Payments', msg: 'All Lightning Transactions Received', data: ({ totalPayments: values[0].payments.length || 0, totalInvoices: values[1].invoices.length || 0 }) });
    res.status(200).json({ listPaymentsAll: values[0], listInvoicesAll: values[1] });
  }).catch((errRes) => {
    const err = common.handleError(errRes, 'Payments', 'All Lightning Transactions Error', req.session.selectedNode);
    return res.status(err.statusCode).json({ message: err.message, error: err.error });
  });
};

export const paymentLookup = (req, res, next) => {
  logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Payments', msg: 'Looking up Payment..' });
  options = common.getOptions(req);
  if (options.error) { return res.status(options.statusCode).json({ message: options.message, error: options.error }); }
  // The lookup view sends the hash base64-encoded with '-' and '_', padding kept; '+' is harmless in a path too.
  const paymentHash = common.parsePathParam(req.params.paymentHash, /^[A-Za-z0-9_+-]+={0,2}$/);
  if (paymentHash === null) { return common.invalidQueryParam(res, 'paymentHash', 'a base64 payment hash'); }
  options.url = req.session.selectedNode.settings.lnServerUrl + '/v2/router/track/' + paymentHash;
  // Deliberately keep the wrapper's default timeout here: this holds a
  // browser-facing response open while tracking, and payments in flight
  // longer than that are delivered via the websocket subscription instead.
  request(options).then((body) => {
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Payments', msg: 'Payment Information Received for ' + req.params.paymentHash, data: body });
    res.status(200).json(body.result || body);
  }).catch((errRes) => {
    const err = common.handleError(errRes, 'Payments', 'Payment Lookup Error', req.session.selectedNode);
    return res.status(err.statusCode).json({ message: err.message, error: err.error });
  });
};

// LND fails a payment with NO_ROUTE both when every route costs more than the fee limit and when no
// route has the liquidity. Ask LND for the cheapest route with no practical limit (21M BTC in sats),
// so the operator can see what the payment would cost. Resolves to that fee when it is above the
// limit, otherwise null. Skipped for invoices with route hints, and for payments pinned to an outgoing
// channel or last hop: the query doesn't take those, so its answer could be for a route the payment
// couldn't use.
const getCheapestRouteFeeAboveLimit = (selNode: SelectedNode, payment, failureReason: string, requestOptions): Promise<number | null> => {
  const feeLimitSat = Number(payment.fee_limit_sat);
  if (failureReason !== 'FAILURE_REASON_NO_ROUTE' || !payment.payment_request || payment.fee_limit_sat === undefined || payment.fee_limit_sat === null || !Number.isFinite(feeLimitSat) ||
    payment.outgoing_chan_ids?.length || payment.last_hop_pubkey) {
    return Promise.resolve(null);
  }
  return decodePaymentFromPaymentRequest(selNode, payment.payment_request, { ...requestOptions }).then((decoded) => {
    const amount = +payment.amt || +decoded?.num_satoshis;
    const destination = common.parseNodePubkey(decoded?.destination);
    if (!destination || !amount || !Number.isInteger(amount) || decoded.route_hints?.length) { return null; }
    const cltv = Number.isInteger(+decoded.cltv_expiry) && +decoded.cltv_expiry > 0 ? '&final_cltv_delta=' + decoded.cltv_expiry : '';
    const url = selNode.settings.lnServerUrl + '/v1/graph/routes/' + destination + '/' + amount + '?fee_limit.fixed=2100000000000000' + cltv;
    return request({ ...requestOptions, url }).then((body) => {
      const fee = Number(body?.routes?.[0]?.total_fees);
      return (Number.isFinite(fee) && fee > feeLimitSat) ? fee : null;
    });
  }).catch(() => null);
};

// The stream has one JSON update per line. A single line arrives already parsed by the request wrapper.
const getLastPaymentUpdate = (body) => {
  if (typeof body !== 'string') { return body; }
  try {
    return JSON.parse(body.trim().split('\n').pop());
  } catch (err) {
    return null;
  }
};

export const sendPayment = (req, res, next) => {
  logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Payments', msg: 'Sending Payment..' });
  options = common.getOptions(req);
  if (options.error) { return res.status(options.statusCode).json({ message: options.message, error: options.error }); }
  options.url = req.session.selectedNode.settings.lnServerUrl + '/v2/router/send';
  if (req.body.last_hop_pubkey) {
    req.body.last_hop_pubkey = Buffer.from(req.body.last_hop_pubkey, 'hex').toString('base64');
  }
  req.body.amp = req.body.amp ?? false;
  req.body.timeout_seconds = (Number.isFinite(+req.body.timeout_seconds) && +req.body.timeout_seconds > 0) ? +req.body.timeout_seconds : 600;
  options.form = JSON.stringify(req.body);
  logger.log({ selectedNode: req.session.selectedNode, level: 'DEBUG', fileName: 'Payments', msg: 'Send Payment Options', data: options.form });
  // Copy before the call: the module-level options is reassigned by every request.
  const { form: _form, ...lookupOptions } = options;
  // LND ends the stream at timeout_seconds with a FAILURE_REASON_TIMEOUT result;
  // give the transport a margin over that so LND's mapped failure always wins
  // the race against the wrapper's own timeout.
  request.post({ ...options, timeout: (+req.body.timeout_seconds + 60) * 1000 }).then((body) => {
    const result = getLastPaymentUpdate(body)?.result;
    if (result?.status === 'FAILED') {
      const failureReason = result.failure_reason || 'FAILURE_REASON_ERROR';
      const err = common.handleError(common.titleCase(failureReason.replace(/_/g, ' ').replace('FAILURE REASON ', '')), 'Payments', 'Send Payment Error', req.session.selectedNode);
      getCheapestRouteFeeAboveLimit(req.session.selectedNode, req.body, failureReason, lookupOptions).then((cheapestRouteFeeSat) => {
        res.status(err.statusCode).json({ message: err.message, error: err.error, ...(cheapestRouteFeeSat !== null ? { cheapest_route_fee_sat: cheapestRouteFeeSat } : {}) });
      }).catch((errRes) => {
        const replyErr = common.handleError(errRes, 'Payments', 'Send Payment Error', req.session.selectedNode);
        if (!res.headersSent) { res.status(replyErr.statusCode).json({ message: replyErr.message, error: replyErr.error }); }
      });
      return;
    }
    if (result?.status === 'SUCCEEDED') {
      logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Payments', msg: 'Payment Sent', data: result });
      return res.status(201).json(result);
    }
    logger.log({ selectedNode: req.session.selectedNode, level: 'ERROR', fileName: 'Payments', msg: 'Send Payment Ended Without A Final Status', error: { status: result?.status, payment_hash: result?.payment_hash } });
    return common.unknownPaymentStatus(res, req.session.selectedNode);
  }).catch((errRes) => {
    const err = common.handleError(errRes, 'Payments', 'Send Payment Error', req.session.selectedNode);
    if (res.headersSent) { return; }
    if (common.mayHaveSentPayment(errRes, req.session.selectedNode)) { return common.unknownPaymentStatus(res, req.session.selectedNode); }
    return res.status(err.statusCode).json({ message: err.message, error: err.error });
  });
};
