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
import { hasSessionToken, issueSessionToken } from '../../backend/utils/sessionToken.js';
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

test('a token limited to the password change does not stand in for the 2FA code at a login', async () => {
  Common.appConfig.enable2FA = true;
  Common.appConfig.secret2FA = 'JBSWY3DPEHPK3PXP';
  const session = newSession();
  const limitedToken = issueSessionToken(session.id, 'NODE_USER', true);
  const res = await run(authenticateUser, request(session, { authenticateWith: 'PASSWORD', authenticationValue: hashOf('password') }, limitedToken));
  assert.equal(res.statusCode, 401);
  assert.match(res.body.error, /^Invalid Password or 2FA Token!/);
});

test('a password change that cannot be saved is answered with an error and changes nothing', async () => {
  const session = newSession();
  const { body } = await login(session, 'password');
  // What is left of a file that was truncated or half-written: the change cannot rewrite it.
  writeFileSync(join(configDir, 'RTL-Config.json'), '{ "multiPassHashed": ');
  const res = await changePassword(session, body.token, hashOf('password'), CHOSEN);
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.error, 'The new password could not be saved to RTL-Config.json, so the password was not changed.');
  assert.equal(res.body.token, undefined);
  assert.equal(Common.appConfig.rtlPass, hashOf('password'));
  // The token of before is still the session's, and the old password still logs in.
  assert.equal((await run(isAuthenticatedForPasswordChange, request(session, {}, body.token))).passed, true);
  assert.equal((await login(newSession(), 'password')).statusCode, 200);
  assert.equal((await login(newSession(), 'a password the operator chose')).statusCode, 401);
});

for (const [name, value] of [['no value', undefined], ['an empty value', ''], ['a value that is not a string', 7]]) {
  test('a login with ' + name + ' is refused, also when no password is stored', async () => {
    for (const stored of [hashOf('password'), undefined, '', 7]) {
      Common.appConfig.rtlPass = stored;
      const body = { authenticateWith: 'PASSWORD' };
      if (value !== undefined) { body.authenticationValue = value; }
      const res = await run(authenticateUser, request(newSession(), body));
      assert.equal(res.statusCode, 401, 'stored password ' + JSON.stringify(stored));
      assert.equal(res.body.token, undefined);
    }
  });
}

test('the changed password is the one a later settings save keeps', async () => {
  // A boot from a file that already holds the hash keeps it in memory, where a settings save
  // takes the value it writes from.
  Common.appConfig.multiPassHashed = hashOf('password');
  Common.appConfig.multiPass = 'password';
  const session = newSession();
  const { body } = await login(session, 'password');
  assert.equal((await changePassword(session, body.token, hashOf('password'), CHOSEN)).statusCode, 200);
  assert.equal(Common.addSecureData({ nodes: [] }).multiPassHashed, CHOSEN);
  assert.equal(Common.addSecureData({ nodes: [] }).multiPass, undefined);
});

test('the password change is refused while the password cannot be changed in the app', async () => {
  // allowPasswordUpdate is false when the password comes from APP_PASSWORD.
  Common.appConfig.allowPasswordUpdate = false;
  const session = newSession();
  const { body } = await login(session, 'password');
  assert.equal(body.passwordChangeRequired, true);
  const res = await changePassword(session, body.token, hashOf('password'), CHOSEN);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.error, 'The password cannot be changed here. It is set with APP_PASSWORD, or authentication is disabled.');
  assert.equal(Common.appConfig.rtlPass, hashOf('password'));
  assert.equal(JSON.parse(readFileSync(join(configDir, 'RTL-Config.json'), 'utf-8')).multiPassHashed, hashOf('password'));
});
