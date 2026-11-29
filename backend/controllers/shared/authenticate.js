import * as otplib from 'otplib';
import * as crypto from 'crypto';
import { Database } from '../../utils/database.js';
import { Logger } from '../../utils/logger.js';
import { Common } from '../../utils/common.js';
import { WSServer } from '../../utils/webSocketServer.js';
import { endAllSessionTokens, endSessionTokens, isSessionTokenFor, issueSessionToken } from '../../utils/sessionToken.js';
const logger = Logger;
const common = Common;
const ONE_MINUTE = 60000;
export const LOCKING_PERIOD = 30 * ONE_MINUTE; // HALF AN HOUR
export const ALLOWED_LOGIN_ATTEMPTS = 5;
export const MAX_TRACKED_ADDRESSES = 1000;
// Keyed by request IP. A Map (not a plain object) so client-supplied keys such as
// "__proto__" cannot collide with Object.prototype, and bounded so an attacker
// rotating addresses cannot grow it without limit (issue #1656).
const failedLoginAttempts = new Map();
const databaseService = Database;
const hasExpired = (failed, currentTime) => currentTime > (failed.lastTried + LOCKING_PERIOD);
const isLocked = (failed, currentTime) => failed.count >= ALLOWED_LOGIN_ATTEMPTS && !hasExpired(failed, currentTime);
export const sweepExpiredAttempts = (currentTime) => {
    for (const [ip, failed] of failedLoginAttempts) {
        if (hasExpired(failed, currentTime)) {
            failedLoginAttempts.delete(ip);
        }
    }
};
export const clearFailedAttempts = () => failedLoginAttempts.clear();
export const trackedAddresses = () => failedLoginAttempts.size;
// Diagnostic for the shared-counter setup: a login request carried X-Forwarded-For but the
// lockout was keyed on the connecting address anyway, so every client behind that proxy
// shares one counter. Detected at the call site (the key equals the socket peer) rather
// than from the config, so a list that names the wrong proxy is caught too. Logged once
// per keyed address, bounded, so a direct caller cannot spend the warning for everyone
// else's proxy. ERROR level because that is the only level the logger prints before a
// node's log file is selected.
const MAX_WARNED_ADDRESSES = 100;
const warnedAddresses = new Set();
export const resetForwardedHeaderWarning = () => warnedAddresses.clear();
const warnIfForwardedHeaderIgnored = (req, reqIP) => {
    if (typeof req.headers['x-forwarded-for'] !== 'string') {
        return;
    }
    const keyedOnPeer = reqIP === 'unix-socket' || reqIP === req.socket?.remoteAddress;
    if (!keyedOnPeer || warnedAddresses.has(reqIP) || warnedAddresses.size >= MAX_WARNED_ADDRESSES) {
        return;
    }
    warnedAddresses.add(reqIP);
    const reason = (reqIP === 'unix-socket') ?
        'RTL is listening on a unix socket path, where no connection has a peer address for trustedProxies to match' :
        (common.trustedProxies ? 'no entry in trustedProxies ("' + common.trustedProxies + '") matches the connecting address ' + reqIP : 'no trustedProxies is configured');
    const remedy = (reqIP === 'unix-socket') ?
        'Listen on a TCP loopback port and set trustedProxies to the proxy\'s address for per-client counters.' :
        'If RTL runs behind a reverse proxy, set trustedProxies (or TRUSTED_PROXIES) to that proxy\'s address.';
    const msg = 'Configuration warning: a login request carried X-Forwarded-For but ' + reason + ', so the header is ignored ' +
        'and the login lockout keys on ' + reqIP + ' for every client behind it. ' + remedy;
    logger.log({ selectedNode: req.session.selectedNode, level: 'ERROR', fileName: 'Authenticate', msg: msg, error: { error: 'X-Forwarded-For ignored: no trusted proxy matched.' } });
};
const loginInterval = setInterval(() => sweepExpiredAttempts(new Date().getTime()), LOCKING_PERIOD);
// The sweeper must not hold the event loop open on its own (it would keep
// `node --test` or a CLI invocation alive for the full 30-minute period).
loginInterval.unref();
// A lookup never stores anything, so first-contact visitors and successful logins do not
// consume a slot in the bounded table; only recordFailedAttempt inserts. The return value is
// the live table entry when one exists (mutating it mutates the table) and a detached
// object otherwise, which only becomes tracked once handed to recordFailedAttempt.
export const getFailedInfo = (reqIP, currentTime) => {
    const existing = failedLoginAttempts.get(reqIP);
    return (existing && !hasExpired(existing, currentTime)) ? existing : { count: 0, lastTried: currentTime };
};
// Records one failure for reqIP and returns the entry now stored for it. Derives the
// entry itself rather than trusting a caller-held object, so a live lockout is immutable
// and an expired one is dropped whatever the caller holds.
export const recordFailedAttempt = (reqIP, currentTime) => {
    const failed = getFailedInfo(reqIP, currentTime);
    // A locked address records nothing more: the 401 it gets must depend on the lockout
    // alone, never on the credential offered (a moving deadline would tell a wrong guess
    // from a right one), and the window is fixed rather than extendable by more failures.
    if (isLocked(failed, currentTime)) {
        return failed;
    }
    failed.count = failed.count + 1;
    failed.lastTried = currentTime;
    // Delete before set so the entry moves to the back: Map iterates in insertion order,
    // so the head is the least recently failed address.
    failedLoginAttempts.delete(reqIP);
    if (failedLoginAttempts.size >= MAX_TRACKED_ADDRESSES) {
        // Evict the least recently failed address that is not currently locked out, so
        // table pressure cannot flush a live lockout; only when every tracked address is
        // locked does the oldest lockout go.
        let evict = failedLoginAttempts.keys().next().value;
        for (const [ip, entry] of failedLoginAttempts) {
            if (!isLocked(entry, currentTime)) {
                evict = ip;
                break;
            }
        }
        failedLoginAttempts.delete(evict);
    }
    failedLoginAttempts.set(reqIP, failed);
    return failed;
};
const handleMultipleFailedAttemptsError = (failed, currentTime, errMsg) => {
    if (isLocked(failed, currentTime)) {
        return {
            message: 'Multiple Failed Login Attempts!',
            error: 'Application locked for ' + (LOCKING_PERIOD / ONE_MINUTE) + ' minutes due to multiple failed attempts!\nTry again after ' + common.convertTimestampToTime((failed.lastTried + LOCKING_PERIOD) / 1000) + '!'
        };
    }
    else {
        return {
            message: 'Authentication Failed!',
            error: errMsg + '\nApplication will be locked after ' + (ALLOWED_LOGIN_ATTEMPTS - failed.count) + ' more unsuccessful attempts!'
        };
    }
};
// The code is checked against this server's clock, which drifts on a host without NTP. Accepting
// the 30 second steps either side of the current one (RFC 6238 section 5.2) absorbs up to 30
// seconds of drift (#1337). The clone keeps otplib's shared authenticator at its defaults.
const totpAuthenticator = otplib.authenticator.clone({ window: 1 });
export const verifyToken = (twoFAToken) => !!(common.appConfig.secret2FA && common.appConfig.secret2FA !== '' && totpAuthenticator.check(twoFAToken, common.appConfig.secret2FA));
// The 2FA setup dialog asks whether a code matches the secret it is about to save. The check
// runs here, not in the browser, so it works however the page was reached (#1850) and uses
// the clock and the window a login will use. Nothing is read from or written to the saved
// configuration. A code that is not six digits is an invalid code; a request without a base32
// secret is a malformed one.
export const verify2FASetupToken = (req, res, next) => {
    const { secret, token } = req.body || {};
    if (typeof secret !== 'string' || !(/^[A-Z2-7]{16,128}$/).test(secret) || typeof token !== 'string') {
        const errMsg = 'secret must be a base32 string of 16 to 128 characters and token a string.';
        const err = common.handleError({ statusCode: 400, message: '2FA Verification Error', error: errMsg }, 'Authenticate', errMsg, req.session.selectedNode);
        return res.status(err.statusCode).json({ message: err.message, error: err.error });
    }
    const valid = (/^\d{6}$/).test(token) && totpAuthenticator.check(token, secret);
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Authenticate', msg: '2FA Setup Code ' + (valid ? 'Verified' : 'Did Not Match') });
    res.status(200).json({ valid: valid });
};
// Mirrors isAuthenticated: a request carrying a valid session JWT has already
// completed 2FA at login, since tokens are only minted after verification when
// 2FA is enabled. Used to exempt in-app re-authorization (e.g. the password
// prompt before on-chain sends) from the TOTP requirement without opening a
// password-only path.
const hasValidAuthToken = (req) => isSessionTokenFor(req.headers.authorization?.split(' ')[1], req.session.id);
// SSO access key check. The key is the hex SHA-256 digest of the cookie file, so a value
// that is not a string of exactly that byte length can never match -- and must be refused
// before the comparison: crypto.timingSafeEqual throws on unequal lengths and Buffer.from on
// a non-string, which the catch-all error handler turned into a 400 carrying the error text
// instead of the 406 an unauthenticated caller is meant to get (issue #1656).
const matchesSSOCookie = (accessKey) => {
    const cookieValue = common.appConfig.SSO.cookieValue;
    if (typeof cookieValue !== 'string' || cookieValue.trim().length < 32 || typeof accessKey !== 'string') {
        return false;
    }
    const expected = Buffer.from(crypto.createHash('sha256').update(cookieValue).digest('hex'), 'utf-8');
    const offered = Buffer.from(accessKey, 'utf-8');
    return offered.length === expected.length && crypto.timingSafeEqual(expected, offered);
};
// The passwords RTL does not accept as a new password: the one a first boot writes and the
// well-known ones of bundled installs (PASSWORD_BLACKLIST in the frontend). The client sends
// the SHA-256 of what was typed, so they are compared as hashes, in the spelling listed here.
const UNACCEPTED_PASSWORDS = ['password', 'changeme', 'moneyprintergobrrr'];
const UNACCEPTED_PASSWORD_HASHES = UNACCEPTED_PASSWORDS.map((password) => crypto.createHash('sha256').update(password).digest('hex'));
export const isUnacceptedPasswordHash = (passwordHash) => typeof passwordHash === 'string' && UNACCEPTED_PASSWORD_HASHES.includes(passwordHash.toLowerCase());
// A password is the stored one only when both are non-empty strings: a request that sends no
// value must not match a configuration that holds none.
const isStoredPassword = (password) => typeof password === 'string' && password !== '' &&
    typeof common.appConfig.rtlPass === 'string' && common.appConfig.rtlPass !== '' && common.appConfig.rtlPass === password;
export const authenticateUser = (req, res, next) => {
    const { authenticateWith, authenticationValue, twoFAToken } = req.body;
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Authenticate', msg: 'Authenticating User..' });
    if (!!common.appConfig.disableAuth) {
        if (!req.session.selectedNode) {
            req.session.selectedNode = common.selectedNode;
        }
        const token = issueSessionToken(req.session.id, 'AUTH_DISABLED_USER');
        logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Authenticate', msg: 'User Disabled Authentication' });
        res.status(200).json({ token: token });
    }
    else if (+common.appConfig.SSO.rtlSSO) {
        if (authenticateWith === 'JWT' && isSessionTokenFor(authenticationValue, req.session.id)) {
            logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Authenticate', msg: 'Password login refused with SSO enabled' });
            res.status(406).json({ message: 'SSO Authentication Error', error: 'Login with Password is not allowed with SSO.' });
        }
        else if (authenticateWith === 'PASSWORD' && matchesSSOCookie(authenticationValue)) {
            common.refreshCookie();
            if (!req.session.selectedNode) {
                req.session.selectedNode = common.selectedNode;
            }
            const token = issueSessionToken(req.session.id, 'SSO_USER');
            logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Authenticate', msg: 'User Authenticated' });
            res.status(200).json({ token: token });
        }
        else {
            // Also the reply for a JWT that does not verify and for an unrecognised
            // authenticateWith, which used to end in a 400 from the error handler and in no response
            // at all, respectively. The client gets one message for all three; the server log
            // names the cause (without echoing the client-supplied mode value).
            const errMsg = 'SSO Authentication Failed! Access key too short or does not match.';
            const cause = (authenticateWith === 'PASSWORD') ? 'access key too short or does not match' :
                (authenticateWith === 'JWT') ? 'session token did not verify' : 'authenticateWith is neither PASSWORD nor JWT';
            const err = common.handleError({ statusCode: 406, message: 'SSO Authentication Error', error: errMsg }, 'Authenticate', 'SSO Authentication Failed! ' + cause, req.session.selectedNode);
            return res.status(err.statusCode).json({ message: err.message, error: err.error });
        }
    }
    else {
        const currentTime = new Date().getTime();
        const reqIP = common.getRequestIP(req);
        if (!reqIP) {
            // Either no socket address (the connection is already gone) or a trusted proxy
            // forwarded something that is not an address. The lockout cannot be applied to an
            // unknown client, so the login is refused rather than counted under a shared key.
            logger.log({ selectedNode: req.session.selectedNode, level: 'ERROR', fileName: 'Authenticate', msg: 'Login refused: client address could not be determined', error: { error: 'No client address.' } });
            return res.status(401).json({ message: 'Authentication Failed!', error: 'Client address could not be determined.' });
        }
        warnIfForwardedHeaderIgnored(req, reqIP);
        const failed = getFailedInfo(reqIP, currentTime);
        const password = authenticationValue;
        // When a second factor is required, neither 401 may say which credential failed:
        // the password check runs first, so a distinct "invalid token" reply would confirm a
        // correct password to a caller without the token.
        const twoFARequired = common.appConfig.enable2FA && common.appConfig.secret2FA && common.appConfig.secret2FA !== '' && !hasValidAuthToken(req);
        const errMsg = twoFARequired ? 'Invalid Password or 2FA Token!' : 'Invalid Password!';
        const passwordMatches = isStoredPassword(password);
        if (passwordMatches && !isLocked(failed, currentTime)) {
            // Gate on the server-side 2FA configuration, not on the request: when 2FA is
            // enabled a token is mandatory, so a request omitting twoFAToken is rejected
            // instead of silently skipping verification. The login UI keys its token prompt
            // on enable2FA, so both fields are consulted — a stale secret with 2FA disabled
            // must not lock the operator out of a UI that never prompts for a token.
            // Requests with a valid session token (in-app re-authorization, e.g. the
            // password prompt before on-chain sends) are exempt from the TOTP requirement.
            if (twoFARequired) {
                if (typeof twoFAToken !== 'string' || twoFAToken === '' || !verifyToken(twoFAToken)) {
                    logger.log({ selectedNode: req.session.selectedNode, level: 'ERROR', fileName: 'Authenticate', msg: 'Invalid Token! Failed IP ' + reqIP, error: { error: 'Invalid token. If codes from the authenticator app keep failing, check that this server\'s clock is synced (NTP).' } });
                    return res.status(401).json(handleMultipleFailedAttemptsError(recordFailedAttempt(reqIP, currentTime), currentTime, errMsg));
                }
            }
            if (!req.session.selectedNode) {
                req.session.selectedNode = common.selectedNode;
            }
            failedLoginAttempts.delete(reqIP);
            // While the stored password is one RTL would not accept as a new one, the token is good
            // for the password change only; the change answers with a token for everything else.
            const passwordChangeRequired = isUnacceptedPasswordHash(common.appConfig.rtlPass);
            const token = issueSessionToken(req.session.id, 'NODE_USER', passwordChangeRequired);
            logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Authenticate', msg: passwordChangeRequired ? 'User Authenticated; the password has to be changed before RTL can be used' : 'User Authenticated' });
            res.status(200).json(passwordChangeRequired ? { token: token, passwordChangeRequired: true } : { token: token });
        }
        else {
            // Reached for a wrong password, or for a correct one refused by a live lockout.
            const wrongPassword = !passwordMatches;
            logger.log({ selectedNode: req.session.selectedNode, level: 'ERROR', fileName: 'Authenticate', msg: (wrongPassword ? 'Invalid Password! Failed IP ' : 'Locked Out! Failed IP ') + reqIP, error: { error: wrongPassword ? 'Invalid password.' : 'Address locked out.' } });
            const recorded = wrongPassword ? recordFailedAttempt(reqIP, currentTime) : failed;
            return res.status(401).json(handleMultipleFailedAttemptsError(recorded, currentTime, errMsg));
        }
    }
};
export const resetPassword = (req, res, next) => {
    const { currPassword, newPassword } = req.body;
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Authenticate', msg: 'Resetting Password..' });
    if (+common.appConfig.SSO.rtlSSO) {
        const errMsg = 'Password cannot be reset for SSO authentication';
        const err = common.handleError({ statusCode: 401, message: 'Password Reset Error', error: errMsg }, 'Authenticate', errMsg, req.session.selectedNode);
        return res.status(err.statusCode).json({ message: err.message, error: err.error });
    }
    else if (common.appConfig.allowPasswordUpdate === false) {
        // The app hides the password form in this case; the next start would take the password
        // from APP_PASSWORD again whatever was saved here.
        const errMsg = 'The password cannot be changed here. It is set with APP_PASSWORD, or authentication is disabled.';
        const err = common.handleError({ statusCode: 403, message: 'Password Reset Error', error: errMsg }, 'Authenticate', errMsg, req.session.selectedNode);
        return res.status(err.statusCode).json({ message: err.message, error: err.error });
    }
    else if (typeof newPassword !== 'string' || newPassword === '') {
        // The new value is stored as it comes and a login compares strings, so anything else would
        // leave no password that can log in, also after a restart.
        const errMsg = 'New password must be a non-empty string.';
        const err = common.handleError({ statusCode: 400, message: 'Password Reset Error', error: errMsg }, 'Authenticate', errMsg, req.session.selectedNode);
        return res.status(err.statusCode).json({ message: err.message, error: err.error });
    }
    else if (isUnacceptedPasswordHash(newPassword)) {
        const errMsg = 'New password cannot be "' + UNACCEPTED_PASSWORDS.slice(0, -1).join('", "') + '" or "' + UNACCEPTED_PASSWORDS[UNACCEPTED_PASSWORDS.length - 1] + '".';
        const err = common.handleError({ statusCode: 400, message: 'Password Reset Error', error: errMsg }, 'Authenticate', errMsg, req.session.selectedNode);
        return res.status(err.statusCode).json({ message: err.message, error: err.error });
    }
    else {
        if (isStoredPassword(currPassword)) {
            // replacePasswordWithHash answers the saved hash, or nothing when RTL-Config.json could
            // not be read or written. The password in use changes only together with the file.
            if (common.replacePasswordWithHash(newPassword) !== newPassword) {
                const errMsg = 'The new password could not be saved to RTL-Config.json, so the password was not changed.';
                const err = common.handleError({ statusCode: 500, message: 'Password Reset Error', error: errMsg }, 'Authenticate', errMsg, req.session.selectedNode);
                return res.status(err.statusCode).json({ message: err.message, error: err.error });
            }
            common.appConfig.rtlPass = newPassword;
            // A settings save writes the hash held here back to the file (addSecureData), and a
            // plain multiPass still held from a first start is no longer the password.
            common.appConfig.multiPassHashed = newPassword;
            delete common.appConfig.multiPass;
            // A new password ends every earlier token, this session's included. The caller's other
            // tabs share its session cookie; the frontend hands them the token returned here.
            endAllSessionTokens();
            WSServer.closeClientsOfSessions(() => true);
            const token = issueSessionToken(req.session.id, 'NODE_USER');
            logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Authenticate', msg: 'Password Reset Successful' });
            res.status(200).json({ token: token });
        }
        else {
            const errMsg = 'Incorrect Old Password';
            const err = common.handleError({ statusCode: 401, message: 'Password Reset Error', error: errMsg }, 'Authenticate', errMsg, req.session.selectedNode);
            return res.status(err.statusCode).json({ message: err.message, error: err.error });
        }
    }
};
export const logoutUser = (req, res, next) => {
    logger.log({ selectedNode: req.session.selectedNode, level: 'INFO', fileName: 'Authenticate', msg: 'Logged out' });
    if (req.session.selectedNode && req.session.selectedNode.index) {
        databaseService.unloadDatabase(+req.session.selectedNode.index, req.session.id);
    }
    const sessionId = req.session.id;
    endSessionTokens(sessionId);
    WSServer.closeClientsOfSessions((clientSessionId) => clientSessionId === sessionId);
    req.session.destroy((err) => {
        // Cookies are set with Path=baseHref; a deletion must name the same path.
        const cookieOptions = { path: common.baseHref || '/' };
        res.clearCookie('connect.sid', cookieOptions);
        res.clearCookie('_csrf', cookieOptions);
        res.clearCookie('XSRF-TOKEN', cookieOptions);
        res.status(200).json({ loggedout: true });
    });
};
