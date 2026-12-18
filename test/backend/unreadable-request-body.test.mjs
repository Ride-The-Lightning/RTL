import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';


// A request body that is not valid JSON is refused by the body parser before any route runs,
// and app.ts answers it from its error handler. The answer is RTL's usual error shape
// ({ message, error }) and describes the problem; neither it nor the log line written for it
// repeats any part of the body that was sent.
// The parser and the handler are wired in the App constructor, so this boots rtl.js in a
// child process and posts to it over HTTP.
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PASSWORD = 'password';

let configDir;
let child;
// Everything the child prints, kept after startup: the logger writes ERROR lines to stderr.
let childOutput = '';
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
  const dir = mkdtempSync(join(tmpdir(), 'rtl-parse-error-'));
  // Enough of a config to get past validateNodeConfig without touching a node (same shape as
  // boot-config.test.mjs); the login only needs multiPass, not a reachable LND.
  mkdirSync(join(dir, 'macaroon'));
  writeFileSync(join(dir, 'macaroon', 'admin.macaroon'), 'not-a-real-macaroon');
  mkdirSync(join(dir, 'backup'));
  writeFileSync(join(dir, 'backup', 'channel-all.bak'), '');
  const config = {
    multiPass: PASSWORD,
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

// Starts rtl.js and resolves once it prints the listening line; rejects if it exits first.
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
    childOutput += chunk;
    if (/Server is up and running/.test(stdout)) { clearTimeout(timer); resolve(proc); }
  });
  proc.stderr.on('data', (chunk) => { stderr += chunk; childOutput += chunk; });
  proc.on('error', (err) => { clearTimeout(timer); reject(err); });
  proc.on('exit', (code) => { clearTimeout(timer); reject(new Error('rtl.js exited with ' + code + ' before listening. stderr: ' + stderr)); });
});

// SIGTERM, then SIGKILL if it lingers; resolves once the process is gone so the config
// directory (which it rewrites on startup and keeps its db in) can be removed safely.
const stop = (proc) => new Promise((resolve) => {
  if (proc.exitCode !== null || proc.signalCode !== null) { resolve(); return; }
  const forceKill = setTimeout(() => proc.kill('SIGKILL'), 5000);
  proc.once('exit', () => { clearTimeout(forceKill); resolve(); });
  proc.kill();
});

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

const MARKER = 'sent-by-the-client-0123456789';

const post = (body, contentType = 'application/json') => fetch(base + '/rtl/api/authenticate', {
  method: 'POST',
  headers: { 'content-type': contentType },
  body
});

// Each unreadable body makes the server write one log line. They are counted so that the log
// test can wait until every one of them has arrived, whichever test sent it.
let unreadableBodiesSent = 0;
const postUnreadable = (body) => {
  unreadableBodiesSent++;
  return post(body);
};
const LOG_LINE = /ERROR: App => Invalid Request: The request body is not valid JSON\./g;

test('a body that is not valid JSON gets a 400 in the usual error shape', async () => {
  const res = await postUnreadable('{"authenticateWith": "PASSWORD", "authenticationValue": [1, 2');
  assert.equal(res.status, 400);
  assert.match(res.headers.get('content-type'), /^application\/json/);
  assert.deepEqual(await res.json(), { message: 'Invalid Request', error: 'The request body is not valid JSON.' });
});

test('the 400 for an unreadable body does not carry the body', async () => {
  const res = await postUnreadable('{"' + MARKER + '": [1, 2');
  assert.equal(res.status, 400);
  const text = await res.text();
  assert.ok(!text.includes(MARKER), 'the response repeats the request body: ' + text);
});

test('a valid JSON body still reaches the route', async () => {
  // No CSRF token was sent, so the request is refused by the CSRF check that sits behind the
  // body parser: a 403, not the parser's 400.
  const res = await post(JSON.stringify({ authenticateWith: 'PASSWORD', authenticationValue: 'x' }));
  assert.equal(res.status, 403);
});

test('the log line for an unreadable body does not quote the body', async () => {
  // The parser's own message quotes the characters around an unexpected token
  // (Unexpected token 'z', ..."onValue": zqxjkvwpyh"... is not valid JSON), so this body puts
  // a recognisable run of characters there.
  const res = await postUnreadable('{"authenticationValue": zqxjkvwpyh-0123456789}');
  assert.equal(res.status, 400);
  // The log arrives on a pipe, separately from the response, so wait for it: one line of the
  // fixed text per unreadable body sent so far, this one's included.
  const logLines = () => (childOutput.match(LOG_LINE) || []).length;
  for (let i = 0; i < 100 && logLines() < unreadableBodiesSent; i++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(logLines(), unreadableBodiesSent, 'expected one fixed log line per unreadable body. Output: ' + childOutput);
  assert.ok(!childOutput.includes('zqxj'), 'the log quotes the request body: ' + childOutput);
});
