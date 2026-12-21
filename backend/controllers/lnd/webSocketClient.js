import request from '../../utils/request.js';
import * as fs from 'fs';
import { join } from 'path';
import { Logger } from '../../utils/logger.js';
import { Common } from '../../utils/common.js';
import { WSServer } from '../../utils/webSocketServer.js';
import { hexOfferDetail } from './offerInvoice.js';
export class LNDWebSocketClient {
    constructor() {
        this.logger = Logger;
        this.common = Common;
        this.wsServer = WSServer;
        this.webSocketClients = [];
        // Invoice subscriptions currently open, keyed '<node index>:<r_hash>', with the server URL
        // each was opened against. Every getinfo asks for the node's open invoices and subscribes to
        // each, and a new invoice is subscribed when it is added, so without this each call opened
        // another unbounded long poll per invoice.
        this.openInvoiceSubscriptions = new Map();
        // A long poll can die without its connection closing (a NAT or proxy dropping it), and then
        // it never settles. Past this age the next getinfo aborts it: it subscribes again to an
        // invoice that is still open, and drops one that no longer is.
        this.invoiceSubscriptionMaxAgeMs = 10 * 60 * 1000;
        // The pending invoices are listed one page at a time; ask for this many explicitly so a full
        // page can be told apart from a complete list.
        this.pendingInvoicesPageSize = 100;
        // LND can receive payments to its own BOLT 12 offers from this version.
        this.offersMinVersion = '0.22.0';
        // The node-wide invoice stream followed for each such node, keyed by node index, and the
        // highest add and settle index each has delivered, so that a stream opened again continues
        // after the last invoice instead of missing what came in between.
        this.openOfferInvoiceStreams = new Map();
        // `forwarded` is the state each recent offer invoice was last sent on in: a stream opened
        // again from both indexes gets an invoice paid in between twice, as added and as settled.
        this.offerInvoiceIndexes = new Map();
        this.offerInvoicesRemembered = 500;
        // Nodes that answered that offers are switched off, and when: they are not followed, and are
        // asked again once the answer is this old, so a node restarted with offers on is picked up.
        this.offersOffSince = new Map();
        this.offersOffRecheckMs = 10 * 60 * 1000;
        // Nodes whose stream is being prepared, so that two getinfo calls do not both open one.
        this.preparingOfferInvoiceStream = new Set();
        // How often each node stopped being watched: a stream prepared before the latest time is
        // not opened.
        this.offerInvoiceUnwatched = new Map();
        this.invoiceSubscriptionKey = (selectedNode, rHash) => selectedNode.index + ':' + rHash?.replace(/\+/g, '-')?.replace(/[/]/g, '_');
        this.connect = (selectedNode) => {
            try {
                const clientExists = this.webSocketClients.find((wsc) => wsc.selectedNode.index === selectedNode.index);
                if (!clientExists && selectedNode.settings.lnServerUrl) {
                    const newWebSocketClient = { selectedNode: selectedNode };
                    this.webSocketClients.push(newWebSocketClient);
                }
            }
            catch (err) {
                throw new Error(err);
            }
        };
        this.fetchUnpaidInvoices = (selectedNode) => {
            this.logger.log({ selectedNode: selectedNode, level: 'INFO', fileName: 'WebSocketClient', msg: 'Getting Unpaid Invoices..' });
            const options = this.setOptionsForSelNode(selectedNode);
            options.url = selectedNode.settings.lnServerUrl + '/v1/invoices?pending_only=true&num_max_invoices=' + this.pendingInvoicesPageSize;
            return request(options).then((body) => {
                this.logger.log({ selectedNode: selectedNode, level: 'INFO', fileName: 'WebSocketClient', msg: 'Unpaid Invoices Received', data: body });
                if (body.invoices && body.invoices.length > 0) {
                    body.invoices.forEach((invoice) => {
                        // Anything not yet final has updates to come: an OPEN invoice, a held one (ACCEPTED)
                        // and one whose payment is still being collected (PENDING_SETTLE).
                        if (invoice.state !== 'SETTLED' && invoice.state !== 'CANCELED') {
                            this.subscribeToInvoice(options, selectedNode, invoice.r_hash);
                        }
                    });
                }
                // A full page may leave pending invoices out, so only a shorter one says what is no longer
                // pending. On a node whose pending list always fills the page, a stream that hung and whose
                // invoice was then settled or cancelled is therefore not dropped and stays until restart;
                // paging through the whole list would close that gap.
                if ((body.invoices || []).length < this.pendingInvoicesPageSize) {
                    this.dropExpiredInvoiceSubscriptions(selectedNode, body.invoices || []);
                }
                return null;
            }).catch((errRes) => {
                const err = this.common.handleError(errRes, 'WebSocketClient', 'Pending Invoices Error', selectedNode);
                return ({ message: err.message, error: err.error });
            });
        };
        // A stream for an invoice the node no longer lists as pending is never asked about again, so
        // one that hung would stay forever. Drop it once past the age limit; a younger one is left to
        // end by itself, as it may be about to deliver the invoice's settle.
        this.dropExpiredInvoiceSubscriptions = (selectedNode, pendingInvoices) => {
            const pending = new Set(pendingInvoices.map((invoice) => this.invoiceSubscriptionKey(selectedNode, invoice.r_hash)));
            const nodePrefix = selectedNode.index + ':';
            this.openInvoiceSubscriptions.forEach((open, key) => {
                if (key.startsWith(nodePrefix) && !pending.has(key) && Date.now() - open.openedAt >= this.invoiceSubscriptionMaxAgeMs) {
                    this.logger.log({ selectedNode: selectedNode, level: 'INFO', fileName: 'WebSocketClient', msg: 'Dropping Subscription to Invoice No Longer Pending ' + key.slice(nodePrefix.length) });
                    this.openInvoiceSubscriptions.delete(key);
                    open.controller.abort();
                }
            });
        };
        this.subscribeToInvoice = (options, selectedNode, rHash) => {
            rHash = rHash?.replace(/\+/g, '-')?.replace(/[/]/g, '_');
            const subscriptionKey = this.invoiceSubscriptionKey(selectedNode, rHash);
            const url = selectedNode.settings.lnServerUrl;
            const open = this.openInvoiceSubscriptions.get(subscriptionKey);
            if (open) {
                if (open.url === url && Date.now() - open.openedAt < this.invoiceSubscriptionMaxAgeMs) {
                    this.logger.log({ selectedNode: selectedNode, level: 'DEBUG', fileName: 'WebSocketClient', msg: 'Already Subscribed to Invoice ' + rHash });
                    return;
                }
                // Too old to trust, or opened against a server URL the node no longer uses.
                this.logger.log({ selectedNode: selectedNode, level: 'INFO', fileName: 'WebSocketClient', msg: 'Replacing Subscription to Invoice ' + rHash });
                open.controller.abort();
            }
            // Forget the subscription once its long poll ends, however it ends, so a later getinfo
            // subscribes again to an invoice that is still open; a replaced one leaves the new entry.
            const subscription = { openedAt: Date.now(), controller: new AbortController(), url: url };
            this.openInvoiceSubscriptions.set(subscriptionKey, subscription);
            const ended = () => {
                if (this.openInvoiceSubscriptions.get(subscriptionKey) === subscription) {
                    this.openInvoiceSubscriptions.delete(subscriptionKey);
                }
            };
            this.logger.log({ selectedNode: selectedNode, level: 'INFO', fileName: 'WebSocketClient', msg: 'Subscribing to Invoice ' + rHash + ' ..' });
            // Copy the options: the caller may pass the session-cached object, and the
            // long poll needs an unbounded timeout without leaking it to other calls.
            options = { ...options, url: url + '/v2/invoices/subscribe/' + rHash, timeout: 0, signal: subscription.controller.signal };
            // The node sends one line per state the invoice goes through and closes the stream after a
            // final one (SETTLED or CANCELED). Which states come in between depends on the invoice type
            // and the LND version, so each update is sent on as it arrives instead of picking one out of
            // the finished response.
            request.stream(options).then((stream) => new Promise((resolve, reject) => {
                let buffered = '';
                // The stream opens with the invoice as it is now. For an invoice still OPEN the browser
                // already has that, so it is only sent if the stream ends without anything newer.
                let heldOpenUpdate = null;
                const send = (msgStr) => {
                    this.logger.log({ selectedNode: selectedNode, level: 'INFO', fileName: 'WebSocketClient', msg: 'Invoice Info Received', data: msgStr });
                    this.wsServer.sendEventsToAllLNClients(msgStr, selectedNode);
                };
                let hasFailed = false;
                const failed = (err) => {
                    hasFailed = true;
                    stream.destroy();
                    reject(err);
                };
                const readUpdate = (line) => {
                    if (line.trim() === '') {
                        return;
                    }
                    const msg = JSON.parse(line);
                    if (!msg.result) {
                        failed({ message: msg.error?.message || 'Unexpected invoice update', error: msg.error || msg });
                        return;
                    }
                    this.logger.log({ selectedNode: selectedNode, level: 'INFO', fileName: 'WebSocketClient', msg: 'Invoice Information Received for ' + rHash });
                    msg.result.r_preimage = msg.result.r_preimage ? Buffer.from(msg.result.r_preimage, 'base64').toString('hex') : '';
                    msg.result.r_hash = msg.result.r_hash ? Buffer.from(msg.result.r_hash, 'base64').toString('hex') : '';
                    msg.result.description_hash = msg.result.description_hash ? Buffer.from(msg.result.description_hash, 'base64').toString('hex') : null;
                    msg['type'] = 'invoice';
                    msg['source'] = 'LND';
                    const msgStr = JSON.stringify(msg);
                    if (msg.result.state === 'OPEN') {
                        heldOpenUpdate = msgStr;
                    }
                    else {
                        heldOpenUpdate = null;
                        send(msgStr);
                    }
                };
                stream.setEncoding('utf8');
                stream.on('data', (chunk) => {
                    if (hasFailed) {
                        return;
                    }
                    const lines = (buffered + chunk).split('\n');
                    buffered = lines.pop();
                    try {
                        lines.forEach((line) => { if (!hasFailed) {
                            readUpdate(line);
                        } });
                    }
                    catch (err) {
                        failed(err);
                    }
                });
                stream.on('end', () => {
                    if (hasFailed) {
                        return;
                    }
                    try {
                        readUpdate(buffered);
                        if (hasFailed) {
                            return;
                        }
                        if (heldOpenUpdate) {
                            send(heldOpenUpdate);
                        }
                        resolve();
                    }
                    catch (err) {
                        failed(err);
                    }
                });
                stream.on('error', reject);
            })).then(() => {
                ended();
            }).catch((errRes) => {
                ended();
                // Aborted on purpose (replaced, or dropped as no longer pending): not an error to report.
                if (subscription.controller.signal.aborted) {
                    return;
                }
                const err = this.common.handleError(errRes, 'Invoices', 'Subscribe to Invoice Error for ' + rHash, selectedNode);
                const errStr = ((typeof err === 'object' && err.message) ? JSON.stringify({ error: err.message + ' ' + rHash }) : (typeof err === 'object') ? JSON.stringify({ error: err + ' ' + rHash }) : ('{ "error": ' + err + ' ' + rHash + ' }'));
                this.wsServer.sendErrorToAllLNClients(errStr, selectedNode);
            });
        };
        // The invoice of a BOLT 12 offer is written only once it is paid, so it is never among the
        // pending invoices subscribed to above. The node's invoice stream delivers it; only invoices
        // that belong to an offer are sent on, the others have their own subscription. The stream has
        // no end of its own: one that ends or fails is opened again by the next getinfo.
        this.subscribeToOfferInvoices = (options, selectedNode) => {
            const nodeIndex = +selectedNode.index;
            const url = selectedNode.settings.lnServerUrl;
            const open = this.openOfferInvoiceStreams.get(nodeIndex);
            if (open) {
                if (open.url === url && Date.now() - open.openedAt < this.invoiceSubscriptionMaxAgeMs) {
                    return;
                }
                // Too old to trust, or opened against a server URL the node no longer uses.
                this.logger.log({ selectedNode: selectedNode, level: 'INFO', fileName: 'WebSocketClient', msg: 'Replacing Offer Invoices Stream' });
                this.openOfferInvoiceStreams.delete(nodeIndex);
                open.controller.abort();
            }
            const off = this.offersOffSince.get(nodeIndex);
            if (off && off.url === url && Date.now() - off.at < this.offersOffRecheckMs) {
                return;
            }
            if (this.preparingOfferInvoiceStream.has(nodeIndex)) {
                return;
            }
            this.preparingOfferInvoiceStream.add(nodeIndex);
            const unwatchedAtStart = this.offerInvoiceUnwatched.get(nodeIndex) || 0;
            const unwatchedSince = () => (this.offerInvoiceUnwatched.get(nodeIndex) || 0) !== unwatchedAtStart;
            // Only a node that has offers switched on can have an invoice for one. A node that says
            // they are off is remembered; one that fails to answer is asked again by the next getinfo.
            request({ ...options, url: url + '/v2/invoices/offers?num_max_offers=1' }).then(() => {
                this.offersOffSince.delete(nodeIndex);
                if (unwatchedSince()) {
                    return null;
                }
                let indexes = this.offerInvoiceIndexes.get(nodeIndex);
                if (indexes && indexes.url === url) {
                    return indexes;
                }
                // First stream for this node: start from its newest invoice, so that a stream opened
                // again before it has delivered anything still continues from a known place.
                return request({ ...options, url: url + '/v1/invoices?reversed=true&num_max_invoices=1' }).then((body) => {
                    if (unwatchedSince()) {
                        return null;
                    }
                    const newest = (body && Array.isArray(body.invoices)) ? body.invoices.reduce((max, invoice) => Math.max(max, +invoice.add_index || 0), 0) : 0;
                    indexes = { url: url, add: newest, settle: 0, forwarded: new Map() };
                    this.offerInvoiceIndexes.set(nodeIndex, indexes);
                    return indexes;
                });
            }).then((indexes) => {
                // Unwatched meanwhile: the node's next getinfo prepares a stream of its own.
                if (!indexes || unwatchedSince()) {
                    return;
                }
                this.preparingOfferInvoiceStream.delete(nodeIndex);
                this.openOfferInvoiceStream(options, selectedNode, indexes);
            }).catch((errRes) => {
                if (!unwatchedSince()) {
                    this.preparingOfferInvoiceStream.delete(nodeIndex);
                }
                const message = errRes?.error?.message || errRes?.message || '';
                if (typeof message === 'string' && message.includes('BOLT 12 offers are disabled')) {
                    this.logger.log({ selectedNode: selectedNode, level: 'INFO', fileName: 'WebSocketClient', msg: 'Offers Are Switched Off, Not Following Invoices for Offers' });
                    this.offersOffSince.set(nodeIndex, { url: url, at: Date.now() });
                    return;
                }
                this.common.handleError(errRes, 'Invoices', 'Offer Invoices Stream Setup Error', selectedNode);
            });
        };
        // Nobody is watching the node any more: close its stream. Its position is dropped too, as the
        // next browser loads the invoices itself and has no use for what was paid in between.
        this.unsubscribeFromOfferInvoices = (selectedNode) => {
            const nodeIndex = +selectedNode.index;
            const open = this.openOfferInvoiceStreams.get(nodeIndex);
            this.offerInvoiceIndexes.delete(nodeIndex);
            this.offerInvoiceUnwatched.set(nodeIndex, (this.offerInvoiceUnwatched.get(nodeIndex) || 0) + 1);
            this.preparingOfferInvoiceStream.delete(nodeIndex);
            if (open) {
                this.logger.log({ selectedNode: selectedNode, level: 'INFO', fileName: 'WebSocketClient', msg: 'Closing Offer Invoices Stream' });
                this.openOfferInvoiceStreams.delete(nodeIndex);
                open.controller.abort();
            }
        };
        this.openOfferInvoiceStream = (options, selectedNode, indexes) => {
            const nodeIndex = +selectedNode.index;
            const url = indexes.url;
            // Unwatched, or pointed at another server, while the stream was being prepared.
            if (this.offerInvoiceIndexes.get(nodeIndex) !== indexes || this.openOfferInvoiceStreams.has(nodeIndex)) {
                return;
            }
            const seen = indexes;
            const stream = { openedAt: Date.now(), controller: new AbortController(), url: url };
            this.openOfferInvoiceStreams.set(nodeIndex, stream);
            const ended = () => {
                if (this.openOfferInvoiceStreams.get(nodeIndex) === stream) {
                    this.openOfferInvoiceStreams.delete(nodeIndex);
                }
            };
            // Without an index the node sends new invoices only; with one, also those after it.
            const resumeFrom = (seen.add > 0 || seen.settle > 0) ? ('?add_index=' + seen.add + '&settle_index=' + seen.settle) : '';
            this.logger.log({ selectedNode: selectedNode, level: 'INFO', fileName: 'WebSocketClient', msg: 'Following Invoices for Offers ' + resumeFrom + ' ..' });
            options = { ...options, url: url + '/v1/invoices/subscribe' + resumeFrom, timeout: 0, signal: stream.controller.signal };
            request.stream(options).then((res) => new Promise((resolve, reject) => {
                let buffered = '';
                let hasFailed = false;
                const failed = (err) => {
                    hasFailed = true;
                    res.destroy();
                    reject(err);
                };
                const readUpdate = (line) => {
                    if (line.trim() === '') {
                        return;
                    }
                    const msg = JSON.parse(line);
                    if (!msg.result) {
                        failed({ message: msg.error?.message || 'Unexpected invoice update', error: msg.error || msg });
                        return;
                    }
                    if (+msg.result.add_index > seen.add) {
                        seen.add = +msg.result.add_index;
                    }
                    if (+msg.result.settle_index > seen.settle) {
                        seen.settle = +msg.result.settle_index;
                    }
                    if (!msg.result.bolt12_detail) {
                        return;
                    }
                    const invoiceKey = String(msg.result.r_hash);
                    if (seen.forwarded.get(invoiceKey) === msg.result.state) {
                        return;
                    }
                    seen.forwarded.delete(invoiceKey);
                    seen.forwarded.set(invoiceKey, msg.result.state);
                    if (seen.forwarded.size > this.offerInvoicesRemembered) {
                        seen.forwarded.delete(seen.forwarded.keys().next().value);
                    }
                    msg.result.r_preimage = msg.result.r_preimage ? Buffer.from(msg.result.r_preimage, 'base64').toString('hex') : '';
                    msg.result.r_hash = msg.result.r_hash ? Buffer.from(msg.result.r_hash, 'base64').toString('hex') : '';
                    msg.result.description_hash = msg.result.description_hash ? Buffer.from(msg.result.description_hash, 'base64').toString('hex') : null;
                    hexOfferDetail(msg.result);
                    msg['type'] = 'invoice';
                    msg['source'] = 'LND';
                    const msgStr = JSON.stringify(msg);
                    this.logger.log({ selectedNode: selectedNode, level: 'INFO', fileName: 'WebSocketClient', msg: 'Offer Invoice Received', data: msgStr });
                    this.wsServer.sendEventsToAllLNClients(msgStr, selectedNode);
                };
                res.setEncoding('utf8');
                res.on('data', (chunk) => {
                    if (hasFailed) {
                        return;
                    }
                    const lines = (buffered + chunk).split('\n');
                    buffered = lines.pop();
                    try {
                        lines.forEach((line) => { if (!hasFailed) {
                            readUpdate(line);
                        } });
                    }
                    catch (err) {
                        failed(err);
                    }
                });
                res.on('end', () => { if (!hasFailed) {
                    resolve();
                } });
                res.on('error', reject);
            })).then(() => {
                ended();
            }).catch((errRes) => {
                ended();
                if (stream.controller.signal.aborted) {
                    return;
                }
                // Logged, and not shown in the browser: nothing the operator did has failed, and the next
                // getinfo follows the stream again.
                this.common.handleError(errRes, 'Invoices', 'Offer Invoices Stream Error', selectedNode);
            });
        };
        this.subscribeToPayment = (options, selectedNode, paymentHash) => {
            this.logger.log({ selectedNode: selectedNode, level: 'INFO', fileName: 'WebSocketClient', msg: 'Subscribing to Payment ' + paymentHash + ' ..' });
            // Copy the options: the long poll needs an unbounded timeout without
            // leaking it to other calls sharing the object.
            options = { ...options, url: selectedNode.settings.lnServerUrl + '/v2/router/track/' + paymentHash, timeout: 0 };
            request(options).then((msg) => {
                this.logger.log({ selectedNode: selectedNode, level: 'INFO', fileName: 'WebSocketClient', msg: 'Payment Information Received for ' + paymentHash });
                msg['type'] = 'payment';
                msg['source'] = 'LND';
                const msgStr = JSON.stringify(msg);
                this.logger.log({ selectedNode: selectedNode, level: 'INFO', fileName: 'WebSocketClient', msg: 'Payment Info Received', data: msgStr });
                this.wsServer.sendEventsToAllLNClients(msgStr, selectedNode);
            }).catch((errRes) => {
                const err = this.common.handleError(errRes, 'Payment', 'Subscribe to Payment Error for ' + paymentHash, selectedNode);
                const errStr = ((typeof err === 'object' && err.message) ? JSON.stringify({ error: err.message + ' ' + paymentHash }) : (typeof err === 'object') ? JSON.stringify({ error: err + ' ' + paymentHash }) : ('{ "error": ' + err + ' ' + paymentHash + ' }'));
                this.wsServer.sendErrorToAllLNClients(errStr, selectedNode);
            });
        };
        this.setOptionsForSelNode = (selectedNode) => {
            const options = { url: '', rejectUnauthorized: false, json: true, form: null };
            try {
                options['headers'] = { 'Grpc-Metadata-macaroon': fs.readFileSync(join(selectedNode.authentication.macaroonPath, 'admin.macaroon')).toString('hex') };
            }
            catch (err) {
                this.logger.log({ selectedNode: selectedNode, level: 'ERROR', fileName: 'WebSocketClient', msg: 'Set Options Error', error: JSON.stringify(err) });
            }
            return options;
        };
        this.disconnect = (selectedNode) => {
            const clientExists = this.webSocketClients.find((wsc) => wsc.selectedNode.index === selectedNode.index);
            if (clientExists) {
                this.logger.log({ selectedNode: clientExists.selectedNode, level: 'INFO', fileName: 'CLWebSocket', msg: 'Disconnecting from the LND\'s Websocket Server..' });
                const clientIdx = this.webSocketClients.findIndex((wsc) => wsc.selectedNode.index === selectedNode.index);
                this.webSocketClients.splice(clientIdx, 1);
            }
            if (selectedNode) {
                this.unsubscribeFromOfferInvoices(selectedNode);
            }
        };
        this.updateSelectedNode = (newSelectedNode) => {
            const clientIdx = this.webSocketClients.findIndex((wsc) => +wsc.selectedNode.index === +newSelectedNode.index);
            let newClient = this.webSocketClients[clientIdx];
            if (!newClient) {
                newClient = { selectedNode: null };
            }
            newClient.selectedNode = JSON.parse(JSON.stringify(newSelectedNode));
            this.webSocketClients[clientIdx] = newClient;
            if (this.webSocketClients[clientIdx].selectedNode.lnVersion === '' || !this.webSocketClients[clientIdx].selectedNode.lnVersion || this.common.isVersionCompatible(this.webSocketClients[clientIdx].selectedNode.lnVersion, '0.11.0')) {
                this.fetchUnpaidInvoices(this.webSocketClients[clientIdx].selectedNode);
            }
            const offersNode = this.webSocketClients[clientIdx].selectedNode;
            if (offersNode.lnVersion && this.common.isVersionCompatible(offersNode.lnVersion, this.offersMinVersion)) {
                this.subscribeToOfferInvoices(this.setOptionsForSelNode(offersNode), offersNode);
            }
        };
        this.wsServer.eventEmitterLND.on('CONNECT', (nodeIndex) => {
            this.connect(this.common.findNode(+nodeIndex));
        });
        this.wsServer.eventEmitterLND.on('DISCONNECT', (nodeIndex) => {
            this.disconnect(this.common.findNode(+nodeIndex));
        });
    }
}
export const LNDWSClient = new LNDWebSocketClient();
