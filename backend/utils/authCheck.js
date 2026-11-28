import { parse } from 'cookie';
import * as cookieParser from 'cookie-parser';
import CSRF from './csrf.js';
import { Common } from './common.js';
import { Logger } from './logger.js';
import { hasSessionToken, isPasswordChangeTokenFor, isSessionTokenFor } from './sessionToken.js';
const common = Common;
const logger = Logger;
const csurfProtection = CSRF.csrfProtection;
const tokenOfRequest = (req) => {
    const authorization = req.headers ? req.headers.authorization : null;
    return typeof authorization === 'string' ? authorization.split(' ')[1] : '';
};
const refuseUnauthenticated = (req, res) => {
    const errMsg = 'Authentication Failed! Please Login First!';
    const err = common.handleError({ statusCode: 401, message: 'Authentication Error', error: errMsg }, 'AuthCheck', errMsg, req.session.selectedNode);
    return res.status(err.statusCode).json({ message: err.message, error: err.error });
};
export const isAuthenticated = (req, res, next) => {
    const token = tokenOfRequest(req);
    if (isSessionTokenFor(token, req.session.id)) {
        return next();
    }
    if (isPasswordChangeTokenFor(token, req.session.id)) {
        // A 403, not a 401: the caller is logged in, and the app answers a 401 by logging out.
        const errMsg = 'Change the password before using RTL.';
        const err = common.handleError({ statusCode: 403, message: 'Password Change Required', error: errMsg }, 'AuthCheck', errMsg, req.session.selectedNode);
        return res.status(err.statusCode).json({ message: err.message, error: err.error });
    }
    return refuseUnauthenticated(req, res);
};
// For the password change only: it also takes the token a login answers with while the stored
// password is one that has to be changed first.
export const isAuthenticatedForPasswordChange = (req, res, next) => {
    const token = tokenOfRequest(req);
    if (isSessionTokenFor(token, req.session.id) || isPasswordChangeTokenFor(token, req.session.id)) {
        return next();
    }
    return refuseUnauthenticated(req, res);
};
// The selected node lives on the session, which every tab of a browser shares, while each tab
// keeps the node it showed at load. After a switch in one tab, another tab's requests for the
// old node would run against the new node's settings: a CLN controller would call the LND
// node's REST URL (issue #1742). Refuse a request whose implementation does not match the
// session's node, so the tab can re-sync instead. An unauthenticated caller gets the usual 401
// first, so the reply says nothing about the selected node to someone not logged in.
const IMPLEMENTATION_ALIASES = { CLT: 'CLN' };
export const isSelectedNodeImplementation = (lnImplementation) => (req, res, next) => {
    const selNodeImplementation = (req.session?.selectedNode?.lnImplementation || '').toUpperCase();
    if (!selNodeImplementation || (IMPLEMENTATION_ALIASES[selNodeImplementation] || selNodeImplementation) === lnImplementation) {
        return next();
    }
    return isAuthenticated(req, res, () => {
        const errMsg = 'This page is for ' + lnImplementation + ', but the selected node is ' + req.session.selectedNode.lnNode + ' (' + selNodeImplementation +
            '). It was probably switched in another tab; reload this page.';
        const err = common.handleError({ statusCode: 409, message: 'Selected Node Mismatch', error: errMsg }, 'AuthCheck', 'Selected Node Mismatch', req.session.selectedNode);
        return res.status(err.statusCode).json({ message: err.message, error: err.error });
    });
};
// The websocket handshake does not pass through the session middleware, so the session id is
// read from the signed session cookie. verifyWSUser and mountEventsOnConnection both use this,
// so the session a socket was let in for is the one closeClientsOfSessions matches it by.
export const sessionIdOfCookieHeader = (cookieHeader) => {
    const cookies = cookieHeader ? parse(cookieHeader) : {};
    return cookies['connect.sid'] ? cookieParser.signedCookie(cookies['connect.sid'], common.secret_key) : null;
};
export const WS_SUBPROTOCOL = 'rtl';
export const verifyWSUser = (info, next) => {
    const headers = JSON.parse(JSON.stringify(info.req.headers));
    const rawProtocol = info.req.headers['sec-websocket-protocol'];
    const protocols = (typeof rawProtocol === 'string' && rawProtocol !== '') ? rawProtocol.split(',').map((s) => s.trim()) : [];
    if (!hasSessionToken(sessionIdOfCookieHeader(info.req.headers.cookie))) {
        next(false, 401, 'Authentication Failed! Please Login First!');
    }
    else if (protocols.length !== 1 || protocols[0] !== WS_SUBPROTOCOL) {
        next(false, 400, 'Invalid WebSocket subprotocol!');
    }
    else {
        try {
            let updatedReq = null;
            try {
                updatedReq = JSON.parse(JSON.stringify(info.req));
            }
            catch (err) {
                updatedReq = info.req;
            }
            let cookies = null;
            try {
                cookies = '{"' + headers.cookie?.replace(/ /g, '')?.replace(/;/g, '","').trim()?.replace(/[=]/g, '":"') + '"}';
                updatedReq['cookies'] = JSON.parse(cookies);
            }
            catch (err) {
                cookies = {};
                updatedReq['cookies'] = JSON.parse(cookies);
                logger.log({ selectedNode: common.selectedNode, level: 'WARN', fileName: 'AuthCheck', msg: '403 Unable to read CSRF token cookie', data: err });
            }
            csurfProtection(updatedReq, null, (err) => {
                if (err) {
                    next(false, 403, 'Invalid CSRF token!');
                }
                else {
                    next(true);
                }
            });
        }
        catch (err) {
            logger.log({ selectedNode: common.selectedNode, level: 'WARN', fileName: 'AuthCheck', msg: '403 Unable to verify CSRF token', data: err });
            next(true);
        }
    }
};
