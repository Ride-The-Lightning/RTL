import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, afterEach, beforeEach } from 'node:test';

import { Common } from '../../backend/utils/common.js';

const RTL_ENV_KEYS = [
  'RTL_CONFIG_PATH', 'DB_DIRECTORY_PATH', 'PORT', 'HOST', 'TRUSTED_PROXIES',
  'RTL_SSO', 'RTL_COOKIE_PATH', 'LOGOUT_REDIRECT_LINK', 'APP_PASSWORD', 'DISABLE_AUTH',
  'LN_IMPLEMENTATION', 'LN_SERVER_URL', 'LND_SERVER_URL', 'MACAROON_PATH', 'RUNE_PATH',
  'LN_API_PASSWORD', 'CONFIG_PATH', 'SWAP_SERVER_URL', 'SWAP_MACAROON_PATH',
  'BOLTZ_SERVER_URL', 'BOLTZ_MACAROON_PATH', 'ENABLE_OFFERS', 'ENABLE_PEERSWAP',
  'BITCOIND_CONFIG_PATH', 'CHANNEL_BACKUP_PATH', 'BLOCK_EXPLORER_URL'
];

const tempDirs = [];

// Point RTL_CONFIG_PATH at a throwaway directory before importing config.js, because
// config.js instantiates Config at module load time and writes/reads RTL-Config.json there.
const initDir = mkdtempSync(join(tmpdir(), 'rtl-config-init-'));
tempDirs.push(initDir);
const initBackup = join(initDir, 'backup');
mkdirSync(initBackup, { recursive: true });
writeFileSync(join(initBackup, 'channel-all.bak'), '');
const savedInitialEnv = {};
for (const key of RTL_ENV_KEYS) {
  savedInitialEnv[key] = process.env[key];
  delete process.env[key];
}
process.env.RTL_CONFIG_PATH = initDir;
process.env.DB_DIRECTORY_PATH = initDir;
process.env.CHANNEL_BACKUP_PATH = initBackup;
const { ConfigService } = await import('../../backend/utils/config.js');
for (const key of RTL_ENV_KEYS) {
  if (savedInitialEnv[key] === undefined) { delete process.env[key]; } else { process.env[key] = savedInitialEnv[key]; }
}

let tempDir = null;
const savedEnv = {};
const savedCommon = {};

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'rtl-config-svc-'));
  tempDirs.push(tempDir);
  for (const key of RTL_ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  savedCommon.nodes = Common.nodes;
  savedCommon.selectedNode = Common.selectedNode;
  savedCommon.appConfig = Common.appConfig;
  savedCommon.port = Common.port;
  savedCommon.host = Common.host;
  savedCommon.trustedProxies = Common.trustedProxies;
  Common.nodes = [];
  Common.selectedNode = { index: 1, lnNode: 'tmp', lnImplementation: 'LND', settings: { logLevel: 'ERROR' } };
});

afterEach(() => {
  for (const key of RTL_ENV_KEYS) {
    if (savedEnv[key] === undefined) { delete process.env[key]; } else { process.env[key] = savedEnv[key]; }
  }
  Common.nodes = savedCommon.nodes;
  Common.selectedNode = savedCommon.selectedNode;
  Common.appConfig = savedCommon.appConfig;
  Common.port = savedCommon.port;
  Common.host = savedCommon.host;
  Common.trustedProxies = savedCommon.trustedProxies;
});

after(async () => {
  // ConfigService opens node log files with fs.createWriteStream().end() asynchronously;
  // wait briefly for those descriptors to finish closing before removing temp directories.
  await new Promise((resolve) => setTimeout(resolve, 100));
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const prepareBackupDir = (dir, name = 'backup') => {
  const bdir = join(dir, name);
  mkdirSync(bdir, { recursive: true });
  writeFileSync(join(bdir, 'channel-all.bak'), '');
  return bdir;
};

const writeJsonConfig = (dir, obj) => {
  writeFileSync(join(dir, 'RTL-Config.json'), JSON.stringify(obj, null, 2));
};

const baseConfig = (dir, overrides = {}) => {
  const backupDir = prepareBackupDir(dir);
  const macDir = join(dir, 'mac');
  mkdirSync(macDir, { recursive: true });
  writeFileSync(join(macDir, 'admin.macaroon'), 'mac');
  return {
    multiPass: 'operator-secret',
    port: '3000',
    defaultNodeIndex: 1,
    dbDirectoryPath: dir,
    SSO: { rtlSSO: 0, rtlCookiePath: '', logoutRedirectLink: '' },
    nodes: [{
      index: 1,
      lnNode: 'Node 1',
      lnImplementation: 'LND',
      authentication: { macaroonPath: macDir, configPath: '' },
      settings: {
        channelBackupPath: backupDir,
        lnServerUrl: 'https://127.0.0.1:8080/v1',
        logLevel: 'ERROR'
      }
    }],
    ...overrides
  };
};

test('ConfigService migrates capitalized Authentication/Settings and legacy enableLogging, hashes multiPass, and strips /v1', () => {
  const backupDir = prepareBackupDir(tempDir);
  const macDir = join(tempDir, 'mac');
  mkdirSync(macDir, { recursive: true });
  writeFileSync(join(macDir, 'admin.macaroon'), 'mac');

  writeJsonConfig(tempDir, {
    multiPass: 'my-secret',
    port: '3005',
    SSO: { rtlSSO: 0, rtlCookiePath: '', logoutRedirectLink: '' },
    nodes: [{
      index: 1,
      lnNode: 'Legacy LND',
      lnImplementation: 'LND',
      Authentication: { macaroonPath: macDir, configPath: '' },
      Settings: {
        enableLogging: true,
        fiatConversion: true,
        channelBackupPath: backupDir,
        lndServerUrl: 'https://127.0.0.1:8080/v1',
        swapServerUrl: 'https://127.0.0.1:8081/v1'
      }
    }]
  });

  process.env.RTL_CONFIG_PATH = tempDir;
  new ConfigService();

  const expectedHash = crypto.createHash('sha256').update('my-secret').digest('hex');
  assert.equal(Common.port, 3005);
  assert.equal(Common.appConfig.rtlPass, expectedHash);
  assert.equal(Common.nodes[0].settings.lnServerUrl, 'https://127.0.0.1:8080');
  assert.equal(Common.nodes[0].settings.swapServerUrl, 'https://127.0.0.1:8081');
  assert.equal(Common.nodes[0].settings.currencyUnit, 'USD');
  assert.equal(Common.selectedNode.index, 1);

  const persisted = JSON.parse(readFileSync(join(tempDir, 'RTL-Config.json'), 'utf-8'));
  assert.equal(persisted.nodes[0].Authentication, undefined);
  assert.equal(persisted.nodes[0].Settings, undefined);
  assert.equal(persisted.nodes[0].settings.enableLogging, undefined);
  assert.equal(persisted.nodes[0].settings.logLevel, 'INFO');
  assert.equal(persisted.multiPass, undefined);
  assert.equal(persisted.multiPassHashed, expectedHash);
});

test('ConfigService validates CLN (including CLT alias), LND, and Eclair (INI and HOCON config files)', () => {
  const backup1 = prepareBackupDir(tempDir, 'b1');
  const backup2 = prepareBackupDir(tempDir, 'b2');
  const backup3 = prepareBackupDir(tempDir, 'b3');
  const iniConf = join(tempDir, 'eclair-ini.conf');
  writeFileSync(iniConf, 'eclair.api.password=ini-secret\n');
  const hoconConf = join(tempDir, 'eclair-hocon.conf');
  writeFileSync(hoconConf, 'eclair { api { password = "hocon-secret" } }\n');

  writeJsonConfig(tempDir, {
    multiPassHashed: 'already-hashed',
    port: 'pipe-name',
    host: '127.0.0.1',
    defaultNodeIndex: 2,
    dbDirectoryPath: tempDir,
    SSO: { rtlSSO: 0, rtlCookiePath: '', logoutRedirectLink: '' },
    nodes: [
      {
        index: 1,
        lnNode: 'CLN Node',
        lnImplementation: 'CLT',
        authentication: { runePath: join(tempDir, 'rune') },
        settings: { channelBackupPath: backup1, lnServerUrl: 'https://127.0.0.1:3010', logLevel: 'ERROR' }
      },
      {
        index: 2,
        lnNode: 'ECL INI',
        lnImplementation: 'ECL',
        authentication: { configPath: iniConf },
        settings: { channelBackupPath: backup2, lnServerUrl: 'http://127.0.0.1:8080', logLevel: 'ERROR' }
      },
      {
        index: 3,
        lnNode: 'ECL HOCON',
        lnImplementation: 'ECL',
        authentication: { configPath: hoconConf },
        settings: { channelBackupPath: backup3, lnServerUrl: 'http://127.0.0.1:8081', logLevel: 'ERROR' }
      }
    ]
  });

  process.env.RTL_CONFIG_PATH = tempDir;
  new ConfigService();

  assert.equal(Common.port, 'pipe-name');
  assert.equal(Common.host, '127.0.0.1');
  assert.equal(Common.nodes[0].lnImplementation, 'CLN');
  assert.equal(Common.nodes[1].authentication.lnApiPassword, 'ini-secret');
  assert.equal(Common.nodes[2].authentication.lnApiPassword, 'hocon-secret');
  assert.equal(Common.selectedNode.index, 2);
});

test('ConfigService applies environment overrides and auth modes (APP_PASSWORD, disableAuth, SSO)', () => {
  const cfg = baseConfig(tempDir);
  delete cfg.multiPass;
  cfg.nodes[0].settings.enablePeerswap = true;
  writeJsonConfig(tempDir, cfg);

  process.env.RTL_CONFIG_PATH = tempDir;
  process.env.APP_PASSWORD = 'env-password';
  process.env.PORT = '-5';
  process.env.LN_SERVER_URL = 'https://127.0.0.1:9090/v1';
  process.env.SWAP_SERVER_URL = 'https://127.0.0.1:9091/v1';
  process.env.SWAP_MACAROON_PATH = join(tempDir, 'loop');
  process.env.BLOCK_EXPLORER_URL = 'https://explorer.example';
  process.env.ENABLE_OFFERS = 'true';
  process.env.ENABLE_PEERSWAP = 'true';
  process.env.BITCOIND_CONFIG_PATH = '/tmp/bitcoin.conf';

  new ConfigService();

  assert.equal(Common.port, false);
  assert.equal(Common.appConfig.allowPasswordUpdate, false);
  assert.equal(Common.appConfig.rtlPass, crypto.createHash('sha256').update('env-password').digest('hex'));
  assert.equal(Common.nodes[0].settings.lnServerUrl, 'https://127.0.0.1:9090');
  assert.equal(Common.nodes[0].settings.swapServerUrl, 'https://127.0.0.1:9091');
  assert.equal(Common.nodes[0].settings.blockExplorerUrl, 'https://explorer.example');
  assert.equal(Common.nodes[0].settings.enableOffers, 'true');
  assert.equal('enablePeerswap' in Common.nodes[0].settings, false);
  assert.equal(Common.nodes[0].settings.bitcoindConfigPath, '/tmp/bitcoin.conf');

  // disableAuth without APP_PASSWORD succeeds and disables password update and 2FA.
  delete process.env.APP_PASSWORD;
  process.env.DISABLE_AUTH = '1';
  new ConfigService();
  assert.equal(Common.appConfig.allowPasswordUpdate, false);
  assert.equal(Common.appConfig.enable2FA, false);

  // SSO with a valid cookie file succeeds.
  delete process.env.DISABLE_AUTH;
  const cookiePath = join(tempDir, '.cookie');
  writeFileSync(cookiePath, 'sso-cookie-value');
  process.env.RTL_SSO = '1';
  process.env.RTL_COOKIE_PATH = cookiePath;
  process.env.LOGOUT_REDIRECT_LINK = 'https://btcpay.local';
  new ConfigService();
  assert.equal(Common.appConfig.SSO.rtlSSO, 1);
  assert.equal(Common.appConfig.SSO.logoutRedirectLink, 'https://btcpay.local');
  assert.equal(Common.appConfig.SSO.cookieValue, 'sso-cookie-value');
});

test('ConfigService throws descriptive errors for invalid auth, missing credentials, bad Eclair config, and missing URLs', () => {
  process.env.RTL_CONFIG_PATH = tempDir;

  // Missing password when auth enabled.
  const noPass = baseConfig(tempDir);
  delete noPass.multiPass;
  writeJsonConfig(tempDir, noPass);
  assert.throws(() => new ConfigService(), /Please set multiPass/);

  // disableAuth + APP_PASSWORD conflict.
  process.env.DISABLE_AUTH = '1';
  process.env.APP_PASSWORD = 'secret';
  assert.throws(() => new ConfigService(), /RTL Password cannot be set with disabled authentication/);
  delete process.env.DISABLE_AUTH;

  // SSO + APP_PASSWORD conflict (with a valid cookie path) and missing cookie path.
  const cookiePath = join(tempDir, '.sso-cookie');
  writeFileSync(cookiePath, 'cookie');
  process.env.RTL_SSO = '1';
  process.env.RTL_COOKIE_PATH = cookiePath;
  assert.throws(() => new ConfigService(), /RTL Password cannot be set with SSO/);
  delete process.env.APP_PASSWORD;
  delete process.env.RTL_COOKIE_PATH;
  assert.throws(() => new ConfigService(), /Please set rtlCookiePath/);
  delete process.env.RTL_SSO;

  // Missing CLN runePath.
  const badCln = baseConfig(tempDir, {
    nodes: [{
      index: 1,
      lnNode: 'CLN',
      lnImplementation: 'CLN',
      authentication: {},
      settings: { channelBackupPath: prepareBackupDir(tempDir, 'b-cln'), lnServerUrl: 'https://127.0.0.1:3010' }
    }]
  });
  writeJsonConfig(tempDir, badCln);
  assert.throws(() => new ConfigService(), /Please set rune path/);

  // Missing LND macaroonPath and missing lnServerUrl.
  const badLnd = baseConfig(tempDir, {
    nodes: [{
      index: 1,
      lnNode: 'LND',
      lnImplementation: 'LND',
      authentication: {},
      settings: { channelBackupPath: prepareBackupDir(tempDir, 'b-lnd') }
    }]
  });
  writeJsonConfig(tempDir, badLnd);
  assert.throws(() => new ConfigService(), /Please set LN Server URL/);

  // Eclair with missing config file and no password.
  const badEcl = baseConfig(tempDir, {
    nodes: [{
      index: 1,
      lnNode: 'ECL',
      lnImplementation: 'ECL',
      authentication: { configPath: join(tempDir, 'does-not-exist.conf') },
      settings: { channelBackupPath: prepareBackupDir(tempDir, 'b-ecl'), lnServerUrl: 'http://127.0.0.1:8080' }
    }]
  });
  writeJsonConfig(tempDir, badEcl);
  assert.throws(() => new ConfigService(), /Invalid config path/);
});

test('ConfigService writes a default RTL-Config.json when none exists', () => {
  const freshDir = join(tempDir, 'fresh');
  mkdirSync(freshDir);
  const backupDir = prepareBackupDir(freshDir);
  process.env.RTL_CONFIG_PATH = freshDir;
  process.env.CHANNEL_BACKUP_PATH = backupDir;
  process.env.DB_DIRECTORY_PATH = freshDir;

  new ConfigService();

  const createdPath = join(freshDir, 'RTL-Config.json');
  assert.ok(existsSync(createdPath));
  const created = JSON.parse(readFileSync(createdPath, 'utf-8'));
  assert.equal(created.nodes.length, 1);
  assert.equal(created.nodes[0].lnImplementation, 'LND');
});
