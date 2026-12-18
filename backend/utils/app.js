import express from 'express';
import sessions from 'express-session';
import cookieParser from 'cookie-parser';
import bodyParser from 'body-parser';
import { join, dirname, posix } from 'path';
import { fileURLToPath } from 'url';
import CORS from './cors.js';
import CSRF from './csrf.js';
import { isSelectedNodeImplementation } from './authCheck.js';
import sharedRoutes from '../routes/shared/index.js';
import lndRoutes from '../routes/lnd/index.js';
import clnRoutes from '../routes/cln/index.js';
import eclRoutes from '../routes/eclair/index.js';
import { Database } from './database.js';
import { Common } from './common.js';
import { Logger } from './logger.js';
import { ECLWSClient } from '../controllers/eclair/webSocketClient.js';
import { LNDWSClient } from '../controllers/lnd/webSocketClient.js';
const ONE_DAY = 1000 * 60 * 60 * 24;
export class ExpressApplication {
    constructor() {
        this.app = express();
        this.logger = Logger;
        this.common = Common;
        this.eclWsClient = ECLWSClient;
        // public clWsClient: CLWebSocketClient = CLWSClient;
        this.lndWsClient = LNDWSClient;
        this.databaseService = Database;
        this.directoryName = dirname(fileURLToPath(import.meta.url));
        this.getApp = () => this.app;
        this.setCORS = () => { CORS.mount(this.app); };
        this.setCSRF = () => { CSRF.mount(this.app); };
        this.setApplicationRoutes = () => {
            this.logger.log({ selectedNode: this.common.selectedNode, level: 'INFO', fileName: 'App', msg: 'Setting up Application Routes..' });
            this.app.use(this.common.baseHref + '/api', sharedRoutes);
            this.app.use(this.common.baseHref + '/api/lnd', isSelectedNodeImplementation('LND'), lndRoutes);
            this.app.use(this.common.baseHref + '/api/cln', isSelectedNodeImplementation('CLN'), clnRoutes);
            this.app.use(this.common.baseHref + '/api/ecl', isSelectedNodeImplementation('ECL'), eclRoutes);
            // index: false leaves the directory index (GET baseHref/) to the catch-all below. Served
            // by express.static it went out without the XSRF-TOKEN cookie, which only the catch-all
            // mints, so a visitor entering at /rtl/ failed their first POST with 403 (issue #1710).
            // The index file stays reachable as a plain file through any spelling that send's
            // decode + normalize collapses back to it (//index.html, /./index.html, %2e, %69…),
            // each the same tokenless entry; send every such spelling to the directory index so
            // there is one entry path. The redirect keeps the query string.
            // A page loaded outside baseHref (/, a bare deep link, a /RTL/ spelling, which Express
            // matches but cookie paths do not) cannot read the XSRF-TOKEN cookie scoped to it: the
            // browser scopes document.cookie to the URL the document was loaded at, and the router's
            // pushState into baseHref is not a load. Its logins went out with no token header and
            // failed until a reload under baseHref (issue #1794), so send it to the directory index too.
            this.app.use((req, res, next) => {
                if (req.method !== 'GET' && req.method !== 'HEAD') {
                    next();
                    return;
                }
                const queryAt = req.url.indexOf('?');
                const rawPathname = queryAt === -1 ? req.url : req.url.slice(0, queryAt);
                // Compared raw, not decoded: the browser's cookie-path match and the static mount both
                // see the raw path, so /%72tl/ or /x%2f..%2frtl/ is outside baseHref even though it
                // decodes into it. Checked before decoding, so an undecodable path is redirected too.
                if (this.common.baseHref && rawPathname !== this.common.baseHref && !rawPathname.startsWith(this.common.baseHref + '/')) {
                    // 302, not 301: browsers keep a 301 indefinitely, and / is the root of an origin
                    // that may serve something else there later.
                    res.set('Cache-Control', 'no-store');
                    res.redirect(302, this.common.baseHref + '/' + (queryAt === -1 ? '' : req.url.slice(queryAt)));
                    return;
                }
                let pathname;
                try {
                    pathname = posix.normalize(decodeURIComponent(rawPathname).replace(/\\/g, '/'));
                }
                catch {
                    next();
                    return; // not decodable: static falls through too, so the catch-all answers it
                }
                if (pathname.replace(/\/+$/, '').toLowerCase() === (this.common.baseHref + '/index.html').toLowerCase()) {
                    // A new session's cookie rides on this 301 and it reflects the query string;
                    // a redirect is heuristically cacheable, so forbid storing it.
                    res.set('Cache-Control', 'no-store');
                    res.redirect(301, this.common.baseHref + '/' + (queryAt === -1 ? '' : req.url.slice(queryAt)));
                    return;
                }
                next();
            });
            this.app.use(this.common.baseHref, express.static(join(this.directoryName, '../..', 'frontend'), { index: false }));
            this.app.use((req, res, next) => {
                // Generate the token once per request: with csrf-csrf every call mints a
                // new token on a first visit, so calling twice would desync the cookie
                // from the header and the _csrf cookie it must match.
                const csrfToken = req.csrfToken ? req.csrfToken() : (req.cookies && req.cookies._csrf) ? req.cookies._csrf : '';
                res.cookie('XSRF-TOKEN', csrfToken, { path: this.common.baseHref || '/' }); // RTL Angular Frontend
                // The response carries a per-client token pair. Every response already gets
                // no-cache from cors.ts, which still lets a shared cache store the pair subject
                // to revalidation; no-store forbids storing it at all.
                res.set('Cache-Control', 'no-store');
                // The address the page was opened at can carry a query string (the access key of a
                // single sign-on link). The page's own requests leave the address out.
                res.set('Referrer-Policy', 'no-referrer');
                res.sendFile(join(this.directoryName, '../..', 'frontend', 'index.html'));
            });
            this.app.use((err, req, res, next) => {
                this.handleApplicationErrors(err, req, res);
                next();
            });
            this.logger.log({ selectedNode: this.common.selectedNode, level: 'INFO', fileName: 'App', msg: 'Application Routes Set' });
        };
        this.handleApplicationErrors = (err, req, res) => {
            switch (err.code) {
                case 'EACCES':
                    this.logger.log({ selectedNode: this.common.selectedNode, level: 'ERROR', fileName: 'App', msg: 'Server requires elevated privileges' });
                    res.status(406).send('Server requires elevated privileges.');
                    break;
                case 'EADDRINUSE':
                    this.logger.log({ selectedNode: this.common.selectedNode, level: 'ERROR', fileName: 'App', msg: 'Server is already in use' });
                    res.status(409).send('Server is already in use.');
                    break;
                case 'ECONNREFUSED':
                    this.logger.log({ selectedNode: this.common.selectedNode, level: 'ERROR', fileName: 'App', msg: 'Server is down/locked' });
                    res.status(401).send('Server is down/locked.');
                    break;
                case 'EBADCSRFTOKEN':
                    // Re-mint the token for the current session so a client retry succeeds
                    // (the stale one may be bound to a destroyed session or rotated secret).
                    try {
                        const csrfToken = CSRF.reMintToken(req, res);
                        res.cookie('XSRF-TOKEN', csrfToken, { path: this.common.baseHref || '/' });
                    }
                    catch (csrfError) {
                        this.logger.log({ selectedNode: this.common.selectedNode, level: 'ERROR', fileName: 'App', msg: 'CSRF Token Re-Mint Failed', error: csrfError });
                    }
                    this.logger.log({ selectedNode: this.common.selectedNode, level: 'ERROR', fileName: 'App', msg: 'Invalid CSRF token. Form tempered.' });
                    res.set('Cache-Control', 'no-store'); // carries the re-minted token pair
                    res.status(403).send('Invalid CSRF token, form tempered.');
                    break;
                default:
                    if (err.type === 'entity.parse.failed') {
                        // The body parser could not read the body as JSON. Its error object carries the body
                        // it was given, and its message can quote the characters around the error; answer in
                        // the shape the API's other errors use, and keep both the response and the log line
                        // to fixed text.
                        this.logger.log({ selectedNode: this.common.selectedNode, level: 'ERROR', fileName: 'App', msg: 'Invalid Request: The request body is not valid JSON.' });
                        res.status(400).json({ message: 'Invalid Request', error: 'The request body is not valid JSON.' });
                        break;
                    }
                    this.logger.log({ selectedNode: this.common.selectedNode, level: 'ERROR', fileName: 'App', msg: 'DEFUALT ERROR', error: err });
                    res.status(400).send(JSON.stringify(err));
                    break;
            }
        };
        this.logger.log({ selectedNode: this.common.selectedNode, level: 'INFO', fileName: 'App', msg: 'Starting Express Application..' });
        // Only the configured proxies may speak for the client: with none, req.ip is the socket
        // peer. Trusting every hop (the previous `true`) let any client rotate X-Forwarded-For
        // to dodge the login lockout (issue #1656). express compiles the list here, so a
        // malformed entry fails at startup rather than on the first request. The setting also
        // governs req.protocol/req.secure/req.hostname/req.ips, none of which server/ reads;
        // both cookies (session, CSRF) are secure:false, so nothing else changes behind TLS.
        try {
            this.app.set('trust proxy', this.common.trustedProxies ? this.common.trustedProxies : false);
        }
        catch (err) {
            this.logger.log({ selectedNode: this.common.selectedNode, level: 'ERROR', fileName: 'App', msg: 'Invalid trustedProxies value "' + this.common.trustedProxies + '": ' + err.message });
            throw err;
        }
        const overBroad = this.common.overBroadTrustedProxies(this.common.trustedProxies);
        if (overBroad.length > 0) {
            // Logged at ERROR: the only level the logger prints before a node's log is selected.
            const msg = 'Configuration warning: trustedProxies entries "' + overBroad.join('", "') + '" cover more than one host. ' +
                'Every client whose address is inside a trusted entry can forge its own address and defeat the login lockout; list the proxy\'s exact address instead';
            this.logger.log({ selectedNode: this.common.selectedNode, level: 'ERROR', fileName: 'App', msg: msg });
        }
        // Every cookie RTL sets (this session cookie, the signed _csrf cookie in csrf.ts and
        // the readable XSRF-TOKEN below) is scoped to baseHref rather than the site-wide
        // default of '/': behind BTCPay Server and similar bundles RTL shares its origin with
        // other applications on sibling paths, and a Path=/ cookie would ride on every request
        // to them, and sit in their document.cookie. Path is no origin boundary; this is only
        // least privilege. The fallback covers a build with an empty baseHref.
        this.app.use(sessions({ secret: this.common.secret_key, saveUninitialized: true, cookie: { secure: false, maxAge: ONE_DAY, path: this.common.baseHref || '/' }, resave: false }));
        this.app.use(cookieParser(this.common.secret_key));
        this.app.use(bodyParser.json({ limit: '25mb' }));
        this.app.use(bodyParser.urlencoded({ extended: false, limit: '25mb' }));
        this.setCORS();
        this.setCSRF();
        this.setApplicationRoutes();
        this.databaseService.migrateDatabase();
    }
}
export default ExpressApplication;
