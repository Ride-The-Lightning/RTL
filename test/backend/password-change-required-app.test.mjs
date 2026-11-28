import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

// The password change a login with "password" asks for, against a real rtl.js with CSRF on
// (the harness is the one in session-token-lifecycle.test.mjs): what the token of such a
// login reaches before the change, and what the change leaves behind. The tests run in order;
// the password is changed once, half way down.

const require = createRequire(import.meta.url);
const WebSocket = require('ws');

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_PASSWORD = 'password';
const CHOSEN_PASSWORD = 'a password the operator chose';
const hashOf = (password) => createHash('sha256').update(password).digest('hex');

let configDir;
let child;
let base;

const freePort = () => new Promise((resolve, reject) => {
  const probe = createServer();
  probe.on('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const port = probe.address().port;
    probe.close(() => resolve(port));
  });
});

const writeConfig = (port) => {
  const dir = mkdtempSync(join(tmpdir(), 'rtl-password-change-'));
  mkdirSync(join(dir, 'macaroon'));
  writeFileSync(join(dir, 'macaroon', 'admin.macaroon'), 'not-a-real-macaroon');
  mkdirSync(join(dir, 'backup'));
  writeFileSync(join(dir, 'backup', 'channel-all.bak'), '');
  const config = {
    // The hash, as in the file of an install that has been started before: a first start
    // replaces the plain multiPass with it.
    multiPassHashed: hashOf(DEFAULT_PASSWORD),
    port: String(port),
    host: '127.0.0.1',
    defaultNodeIndex: 1,
    dbDirectoryPath: dir,
    SSO: { rtlSSO: 0, rtlCookiePath: '', logoutRedirectLink: '' },
    nodes: [{
      index: 1,
      lnNode: 'Node 1',
      lnImplementation: 'LND',
      authentication: { macaroonPath: join(dir, 'macaroon'), configPath: '' },
      settings: {
        userPersona: 'MERCHANT', themeMode: 'DAY', themeColor: 'PURPLE', logLevel: 'ERROR',
        channelBackupPath: join(dir, 'backup'), lnServerUrl: 'https://127.0.0.1:1',
        fiatConversion: false, unannouncedChannels: false, blockExplorerUrl: 'https://mempool.space'
      }
    }]
  };
  writeFileSync(join(dir, 'RTL-Config.json'), JSON.stringify(config, null, 2));
  return dir;
};

const boot = (dir) => new Promise((resolve, reject) => {
  const cleanEnv = { ...process.env };
  ['TRUSTED_PROXIES', 'PORT', 'HOST', 'RTL_SSO', 'RTL_COOKIE_PATH', 'APP_PASSWORD', 'DISABLE_AUTH', 'LN_IMPLEMENTATION', 'LN_SERVER_URL', 'MACAROON_PATH', 'CHANNEL_BACKUP_PATH']
    .forEach((key) => delete cleanEnv[key]);
  const proc = spawn(process.execPath, ['rtl.js'], {
    cwd: repoRoot,
    env: { ...cleanEnv, NODE_ENV: 'production', RTL_CONFIG_PATH: dir, DB_DIRECTORY_PATH: dir }
  });
  let stdout = '';
  let stderr = '';
  const timer = setTimeout(() => { proc.kill('SIGKILL'); reject(new Error('rtl.js did not start within 20s. stderr: ' + stderr)); }, 20000);
  proc.stdout.on('data', (chunk) => {
    stdout += chunk;
    if (/Server is up and running/.test(stdout)) { clearTimeout(timer); resolve(proc); }
  });
  proc.stderr.on('data', (chunk) => { stderr += chunk; });
  proc.on('error', (err) => { clearTimeout(timer); reject(err); });
  proc.on('exit', (code) => { clearTimeout(timer); reject(new Error('rtl.js exited with ' + code + ' before listening. stderr: ' + stderr)); });
});

const stop = (proc) => new Promise((resolve) => {
  if (proc.exitCode !== null || proc.signalCode !== null) { resolve(); return; }
  const forceKill = setTimeout(() => proc.kill('SIGKILL'), 5000);
  proc.once('exit', () => { clearTimeout(forceKill); resolve(); });
  proc.kill();
});

const cookieJar = () => {
  const cookies = new Map();
  return {
    absorb: (res) => res.headers.getSetCookie().forEach((line) => {
      const [pair] = line.split(';');
      const [name, value] = pair.split('=');
      cookies.set(name.trim(), value);
    }),
    get: (name) => cookies.get(name),
    header: () => Array.from(cookies, ([name, value]) => name + '=' + value).join('; ')
  };
};

// A browser that has loaded RTL: a session cookie and the CSRF token pair, not logged in.
const newBrowser = async () => {
  const jar = cookieJar();
  jar.absorb(await fetch(base + '/rtl/', { redirect: 'manual' }));
  return jar;
};

const headers = (jar, token) => ({
  'content-type': 'application/json', cookie: jar.header(), 'x-xsrf-token': jar.get('XSRF-TOKEN') || '', ...(token ? { authorization: 'Bearer ' + token } : {})
});
const post = (path, jar, token, body = {}) => fetch(base + '/rtl/api' + path, { method: 'POST', headers: headers(jar, token), body: JSON.stringify(body) });
const get = (path, jar, token) => fetch(base + '/rtl/api' + path, { headers: headers(jar, token) });

const login = async (password) => {
  const jar = await newBrowser();
  const res = await post('/authenticate', jar, null, { authenticateWith: 'PASSWORD', authenticationValue: hashOf(password) });
  jar.absorb(res);
  return { jar, status: res.status, body: await res.json().catch(() => ({})) };
};

// Resolves with how the websocket ended up: open (the first message was accepted), or refused
// at the handshake or closed after the first message.
const openSocket = (jar, token) => new Promise((resolve) => {
  let done = false;
  const finish = (result) => {
    if (done) { return; }
    done = true;
    resolve(result);
  };
  const socket = new WebSocket(base.replace(/^http/, 'ws') + '/rtl/api/ws', 'rtl', { headers: { cookie: jar.header() } });
  socket.once('open', () => {
    socket.send(JSON.stringify({ type: 'auth', token, nodeIndex: '1' }));
    // The server stops answering pings once it closes on a bad first message.
    socket.ping();
  });
  socket.once('pong', () => { finish({ opened: true }); socket.close(); });
  socket.once('close', (code) => finish({ opened: false, code }));
  socket.once('unexpected-response', (req, res) => {
    finish({ opened: false, status: res.statusCode });
    req.destroy();
  });
  socket.once('error', () => finish({ opened: false, status: null }));
});

const storedHash = () => JSON.parse(readFileSync(join(configDir, 'RTL-Config.json'), 'utf-8')).multiPassHashed;

before(async () => {
  const port = await freePort();
  configDir = writeConfig(port);
  base = 'http://127.0.0.1:' + port;
  child = await boot(configDir);
});

after(async () => {
  if (child) { await stop(child); }
  if (configDir) { rmSync(configDir, { recursive: true, force: true }); }
});

const CHANGE_FIRST = { message: 'Password Change Required', error: 'Change the password before using RTL.' };
let limited;

test('a login with "password" says that the password has to be changed', async () => {
  limited = await login(DEFAULT_PASSWORD);
  assert.equal(limited.status, 200);
  assert.equal(limited.body.passwordChangeRequired, true);
  assert.equal(typeof limited.body.token, 'string');
});

test('before the change, the routes of the app answer its token with a 403', async () => {
  const { jar, body } = limited;
  for (const res of [
    await post('/conf/updateSelNode/1/-1', jar, body.token),
    await post('/conf/application', jar, body.token, { defaultNodeIndex: 1, nodes: [] }),
    await get('/conf/config/lnd', jar, body.token),
    await get('/lnd/getinfo', jar, body.token),
    await get('/pagesettings', jar, body.token)
  ]) {
    assert.equal(res.status, 403, res.url);
    assert.deepEqual(await res.json(), CHANGE_FIRST, res.url);
  }
});

test('before the change, the configuration is the one sent before login', async () => {
  const conf = await (await get('/conf', limited.jar, limited.body.token)).json();
  assert.deepEqual(Object.keys(conf).sort(), ['SSO', 'allowPasswordUpdate', 'enable2FA', 'nodes', 'selectedNodeIndex']);
  assert.deepEqual(conf.nodes, [{ index: 1, settings: { userPersona: 'MERCHANT', themeMode: 'DAY', themeColor: 'PURPLE' } }]);
});

test('before the change, the websocket is refused at the handshake', async () => {
  const socket = await openSocket(limited.jar, limited.body.token);
  assert.deepEqual(socket, { opened: false, status: 401 });
});

test('the change answers with a token for the whole app, and the websocket opens', async () => {
  const { jar, body } = limited;
  const res = await post('/authenticate/reset', jar, body.token, { currPassword: hashOf(DEFAULT_PASSWORD), newPassword: hashOf(CHOSEN_PASSWORD) });
  assert.equal(res.status, 200);
  const changed = await res.json();
  assert.equal(changed.passwordChangeRequired, undefined);
  assert.equal((await post('/conf/updateSelNode/1/-1', jar, changed.token)).status, 200);
  assert.equal((await post('/conf/updateSelNode/1/-1', jar, body.token)).status, 401, 'the token of before the change is still accepted');
  assert.deepEqual(await openSocket(jar, changed.token), { opened: true });
  limited.fullToken = changed.token;
});

test('a settings save after the change leaves the new password in the configuration file', async () => {
  assert.equal(storedHash(), hashOf(CHOSEN_PASSWORD), 'setup: the change wrote the new hash');
  const conf = await (await get('/conf', limited.jar, limited.fullToken)).json();
  const res = await post('/conf/application', limited.jar, limited.fullToken, { defaultNodeIndex: conf.defaultNodeIndex, nodes: conf.nodes });
  assert.equal(res.status, 201);
  assert.equal(storedHash(), hashOf(CHOSEN_PASSWORD));
});

test('after the change a login needs the new password and asks for no further change', async () => {
  assert.equal((await login(DEFAULT_PASSWORD)).status, 401);
  const next = await login(CHOSEN_PASSWORD);
  assert.equal(next.status, 200);
  assert.equal(next.body.passwordChangeRequired, undefined);
  assert.equal((await post('/conf/updateSelNode/1/-1', next.jar, next.body.token)).status, 200);
});

test('a login without a value is refused', async () => {
  const jar = await newBrowser();
  const res = await post('/authenticate', jar, null, { authenticateWith: 'PASSWORD' });
  assert.equal(res.status, 401);
});
