import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';

import express from 'express';
import * as otplib from 'otplib';

import authenticateRoutes from '../../backend/routes/shared/authenticate.js';
import { Common } from '../../backend/utils/common.js';
import { issueSessionToken } from '../../backend/utils/sessionToken.js';

const { authenticator } = otplib;

// Issue #1850: the 2FA setup dialog checked the code in the browser with WebCrypto, which a
// page opened over plain http on anything but localhost does not have, so every code was
// refused there. The dialog now asks the server, which checks the code against the secret the
// dialog is about to save, with the same one-step window as a login.
const SECRET = 'JBSWY3DPEHPK3PXP';
const SESSION_ID = 'setup-session';
const STEP_MS = 30 * 1000;
const PINNED_NOW = 1900000000000 + STEP_MS / 2;
const codeFrom = (offsetSteps, secret = SECRET) => authenticator.clone({ epoch: PINNED_NOW + offsetSteps * STEP_MS }).generate(secret);

Common.appConfig = {
  defaultNodeIndex: 0, selectedNodeIndex: 0, rtlConfFilePath: '', dbDirectoryPath: '', rtlPass: 'hashed-password', allowPasswordUpdate: true,
  enable2FA: false, secret2FA: '', SSO: { rtlSSO: 0, rtlCookiePath: '', logoutRedirectLink: '', cookieValue: '' }, nodes: []
};
Common.nodes = [{ index: 1, lnNode: 'Node 1', lnImplementation: 'LND', authentication: {}, settings: { userPersona: 'MERCHANT', themeMode: 'DAY', themeColor: 'PURPLE', lnServerUrl: 'https://10.0.0.5:8080' } }];
Common.selectedNode = Common.nodes[0];

const withServer = async (fn) => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.session = { id: SESSION_ID }; next(); });
  app.use('/api/authenticate', authenticateRoutes);
  app.use((req, res) => { res.status(404).json({ error: 'Not handled by the router' }); });
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const realNow = Date.now;
  Date.now = () => PINNED_NOW;
  try {
    await fn((body, token = issueSessionToken(SESSION_ID, 'NODE_USER')) => fetch('http://127.0.0.1:' + server.address().port + '/api/authenticate/2fa/verify', {
      method: 'POST',
      headers: token ? { 'content-type': 'application/json', authorization: 'Bearer ' + token } : { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(3000)
    }));
  } finally {
    Date.now = realNow;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
};

test('a code of the current step, or one step either side, is valid for the secret sent with it', async () => {
  await withServer(async (post) => {
    for (const offsetSteps of [-1, 0, 1]) {
      const res = await post({ secret: SECRET, token: codeFrom(offsetSteps) });
      assert.equal(res.status, 200, 'offset ' + offsetSteps);
      assert.deepEqual(await res.json(), { valid: true }, 'offset ' + offsetSteps);
    }
  });
});

test('the check uses the secret of the request, with no 2FA secret saved yet', async () => {
  assert.equal(Common.appConfig.secret2FA, '');
  await withServer(async (post) => {
    const otherSecret = 'GEZDGNBVGY3TQOJQ';
    assert.deepEqual(await (await post({ secret: otherSecret, token: codeFrom(0, otherSecret) })).json(), { valid: true });
    assert.deepEqual(await (await post({ secret: otherSecret, token: codeFrom(0, SECRET) })).json(), { valid: false });
  });
  assert.equal(Common.appConfig.secret2FA, '', 'the check saves nothing');
});

test('a code two steps away, or one that is not six digits, is answered as not valid', async () => {
  await withServer(async (post) => {
    for (const token of [codeFrom(-2), codeFrom(2), '12345', '1234567', '12345a', '123 456', '']) {
      const res = await post({ secret: SECRET, token });
      assert.equal(res.status, 200, JSON.stringify(token));
      assert.deepEqual(await res.json(), { valid: false }, JSON.stringify(token));
    }
  });
});

test('a request without a usable secret or a string code is refused with a 400', async () => {
  await withServer(async (post) => {
    for (const body of [{}, { token: codeFrom(0) }, { secret: SECRET }, { secret: '', token: codeFrom(0) }, { secret: 'not base32!', token: codeFrom(0) }, { secret: 'A'.repeat(129), token: codeFrom(0) }, { secret: ['JBSWY3DPEHPK3PXP'], token: codeFrom(0) }, { secret: SECRET, token: 123456 }]) {
      const res = await post(body);
      assert.equal(res.status, 400, JSON.stringify(body));
    }
  });
});

test('the check needs a logged-in session', async () => {
  await withServer(async (post) => {
    const res = await post({ secret: SECRET, token: codeFrom(0) }, '');
    assert.equal(res.status, 401);
    assert.equal((await res.json()).valid, undefined);
  });
});
