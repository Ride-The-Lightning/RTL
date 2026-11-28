import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, afterEach, beforeEach } from 'node:test';

import { authenticateUser, resetPassword } from '../../backend/controllers/shared/authenticate.js';
import { getApplicationSettings } from '../../backend/controllers/shared/RTLConf.js';
import { isAuthenticated, isAuthenticatedForPasswordChange } from '../../backend/utils/authCheck.js';
import { Common } from '../../backend/utils/common.js';
import { hasSessionToken } from '../../backend/utils/sessionToken.js';
import { WSServer } from '../../backend/utils/webSocketServer.js';

// While the stored password is one of the passwords the settings page does not accept as a new
// password ("password", "changeme", "moneyprintergobrrr"), a login answers with a token that
// only the password change accepts, and says so in its reply. Every other route, the full
// configuration and the websocket need the token the password change returns. The password
// change refuses those values as the new password.

after(() => clearInterval(WSServer.pingInterval));

const hashOf = (password) => createHash('sha256').update(password).digest('hex');
const CHOSEN = hashOf('a password the operator chose');

const saved = {};
let configDir;
let sessionCounter = 0;
let ipCounter = 0;

const useStoredPassword = (password) => {
  Common.appConfig.rtlPass = hashOf(password);
  writeFileSync(join(configDir, 'RTL-Config.json'), JSON.stringify({ multiPassHashed: hashOf(password) }));
};

beforeEach(() => {
  Object.assign(saved, { appConfig: Common.appConfig, nodes: Common.nodes, selectedNode: Common.selectedNode, configPath: process.env.RTL_CONFIG_PATH });
  configDir = mkdtempSync(join(tmpdir(), 'rtl-password-change-'));
  process.env.RTL_CONFIG_PATH = configDir;
  Common.nodes = [{ index: 1, lnNode: 'Node 1', lnImplementation: 'LND', authentication: {}, settings: { userPersona: 'MERCHANT', themeMode: 'DAY', themeColor: 'PURPLE', lnServerUrl: 'https://10.0.0.5:8080' } }];
  Common.selectedNode = Common.nodes[0];
  Common.appConfig = {
    defaultNodeIndex: 1, selectedNodeIndex: 1, rtlConfFilePath: configDir, dbDirectoryPath: configDir, rtlPass: '', allowPasswordUpdate: true, disableAuth: false,
    enable2FA: false, secret2FA: '', SSO: { rtlSSO: 0, rtlCookiePath: '', logoutRedirectLink: '', cookieValue: '' }, nodes: Common.nodes
  };
  useStoredPassword('password');
});

afterEach(() => {
  Common.appConfig = saved.appConfig;
  Common.nodes = saved.nodes;
  Common.selectedNode = saved.selectedNode;
  if (saved.configPath === undefined) { delete process.env.RTL_CONFIG_PATH; } else { process.env.RTL_CONFIG_PATH = saved.configPath; }
  rmSync(configDir, { recursive: true, force: true });
});

const newSession = () => {
  sessionCounter = sessionCounter + 1;
  return { id: 'password-change-session-' + sessionCounter };
};

const request = (session, body, token) => {
  ipCounter = ipCounter + 1;
  const ip = '10.9.' + ((ipCounter >> 8) & 255) + '.' + (ipCounter & 255);
  return { body: body, session: session, headers: token ? { authorization: 'Bearer ' + token } : {}, ip: ip, connection: {}, socket: { remoteAddress: ip } };
};

// Runs a controller or a guard; resolves with the reply, or with { passed: true } when a guard
// calls next().
const run = (handler, req) => new Promise((resolve) => {
  const res = { statusCode: null, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; resolve(res); return res; };
  handler(req, res, () => resolve({ passed: true }));
});

const login = (session, password) => run(authenticateUser, request(session, { authenticateWith: 'PASSWORD', authenticationValue: hashOf(password) }));
const changePassword = (session, token, currPassword, newPassword) => run(resetPassword, request(session, { currPassword: currPassword, newPassword: newPassword }, token));

for (const stored of ['password', 'changeme', 'moneyprintergobrrr']) {
  test('a login with the stored password "' + stored + '" answers with a token that only the password change accepts', async () => {
    useStoredPassword(stored);
    const session = newSession();
    const res = await login(session, stored);
    assert.equal(res.statusCode, 200);
    assert.equal(typeof res.body.token, 'string');
    assert.equal(res.body.passwordChangeRequired, true);

    const refused = await run(isAuthenticated, request(session, {}, res.body.token));
    assert.equal(refused.statusCode, 403);
    assert.equal(refused.body.error, 'Change the password before using RTL.');

    const allowed = await run(isAuthenticatedForPasswordChange, request(session, {}, res.body.token));
    assert.equal(allowed.passed, true);
  });
}

test('with that token the configuration is the one sent before login, and the websocket stays closed', async () => {
  const session = newSession();
  const { body } = await login(session, 'password');
  const conf = await run(getApplicationSettings, request(session, {}, body.token));
  assert.equal(conf.statusCode, 200);
  assert.deepEqual(conf.body, {
    selectedNodeIndex: 1, disableAuth: false, enable2FA: false, SSO: { rtlSSO: 0 }, allowPasswordUpdate: true,
    nodes: [{ index: 1, settings: { userPersona: 'MERCHANT', themeMode: 'DAY', themeColor: 'PURPLE' } }]
  });
  assert.equal(hasSessionToken(session.id), false);
});

test('the password change with that token returns a token every route accepts', async () => {
  const session = newSession();
  const { body } = await login(session, 'password');
  const res = await changePassword(session, body.token, hashOf('password'), CHOSEN);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.passwordChangeRequired, undefined);
  assert.equal(JSON.parse(readFileSync(join(configDir, 'RTL-Config.json'), 'utf-8')).multiPassHashed, CHOSEN);

  assert.equal((await run(isAuthenticated, request(session, {}, res.body.token))).passed, true);
  assert.equal(hasSessionToken(session.id), true);
  // The token from before the change is no longer accepted, also not for another change.
  assert.equal((await run(isAuthenticatedForPasswordChange, request(session, {}, body.token))).statusCode, 401);

  const next = await login(newSession(), 'a password the operator chose');
  assert.equal(next.statusCode, 200);
  assert.equal(next.body.passwordChangeRequired, undefined);
});

test('a login with a password the operator chose answers with a token every route accepts', async () => {
  useStoredPassword('a password the operator chose');
  const session = newSession();
  const res = await login(session, 'a password the operator chose');
  assert.equal(res.statusCode, 200);
  assert.deepEqual(Object.keys(res.body), ['token']);
  assert.equal((await run(isAuthenticated, request(session, {}, res.body.token))).passed, true);
  assert.equal((await run(isAuthenticatedForPasswordChange, request(session, {}, res.body.token))).passed, true);
});

for (const refusedPassword of ['password', 'changeme', 'moneyprintergobrrr']) {
  test('the password change refuses "' + refusedPassword + '" as the new password', async () => {
    useStoredPassword('a password the operator chose');
    const session = newSession();
    const { body } = await login(session, 'a password the operator chose');
    const res = await changePassword(session, body.token, CHOSEN, hashOf(refusedPassword));
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.error, 'New password cannot be "password", "changeme" or "moneyprintergobrrr".');
    assert.equal(Common.appConfig.rtlPass, CHOSEN);
    assert.equal(JSON.parse(readFileSync(join(configDir, 'RTL-Config.json'), 'utf-8')).multiPassHashed, CHOSEN);
    // The token is still good: nothing was changed.
    assert.equal((await run(isAuthenticated, request(session, {}, body.token))).passed, true);
  });
}

test('without a token neither guard lets a request through', async () => {
  const session = newSession();
  assert.equal((await run(isAuthenticated, request(session, {}))).statusCode, 401);
  assert.equal((await run(isAuthenticatedForPasswordChange, request(session, {}))).statusCode, 401);
});
