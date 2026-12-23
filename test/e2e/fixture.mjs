import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const dockerDir = join(root, 'docker');
export const envFiles = [join(dockerDir, '.env'), join(dockerDir, 'e2e.env')];
export const outDir = process.env.RTL_E2E_OUT || join(tmpdir(), 'rtl-e2e');
export const resultFile = join(outDir, 'results.json');

const readEnv = (file) => Object.fromEntries(readFileSync(file, 'utf8').split('\n').
  map((line) => (/^([A-Z_]+)=(.*)$/).exec(line.trim())).filter(Boolean).map((match) => [match[1], match[2]]));
export const env = Object.assign({}, ...envFiles.map(readEnv));
export const rtlUrl = 'http://localhost:' + env.RTL_PORT + '/rtl/';
export const rtlPassword = env.RTL_PASSWORD;

export const nodes = {
  alice: { name: 'alice', implementation: 'LND', label: 'alice (LND)' },
  bob: { name: 'bob', implementation: 'LND', label: 'bob (LND)' },
  carol: { name: 'carol', implementation: 'LND', label: 'carol (LND)' },
  dave: { name: 'dave', implementation: 'LND', label: 'dave (LND)' },
  cln: { name: 'cln', implementation: 'CLN', label: 'cln (CLN)' },
  cln2: { name: 'cln2', implementation: 'CLN', label: 'cln2 (CLN)' },
  eclair: { name: 'eclair', implementation: 'ECL', label: 'eclair (ECL)' },
  eclair2: { name: 'eclair2', implementation: 'ECL', label: 'eclair2 (ECL)' }
};

export const compose = (args, options = {}) => execFileSync('docker', ['compose', ...envFiles.flatMap((file) => ['--env-file', file]), ...args],
  { cwd: dockerDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, COMPOSE_PROGRESS: 'quiet' }, ...options });

const inContainer = (service, args) => execFileSync('docker', ['exec', env.COMPOSE_PROJECT_NAME + '_' + service, ...args],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 }).trim();

export const bitcoin = (...args) => inContainer('bitcoind', ['bitcoin-cli', '-regtest', '-rpcuser=' + env.BITCOIN_RPC_USER,
  '-rpcpassword=' + env.BITCOIN_RPC_PASSWORD, '-rpcport=' + env.BITCOIN_RPC_PORT, ...args.map(String)]);
const lnd = (node, ...args) => JSON.parse(inContainer(node, ['lncli', '--network=regtest', '--lnddir=/root/.lnd', ...args]));
const cln = (node, ...args) => JSON.parse(inContainer(node, ['lightning-cli', '--network=regtest', ...args]));
const eclair = (node, ...args) => inContainer(node, ['eclair-cli', '-p', env.ECLAIR_API_PASSWORD || 'rtldev', ...args]);

const cli = {
  LND: {
    info: (node) => { const info = lnd(node, 'getinfo'); return { pubkey: info.identity_pubkey, height: info.block_height, synced: info.synced_to_chain }; },
    address: (node) => lnd(node, 'newaddress', 'p2wkh').address,
    confirmedSats: (node) => +lnd(node, 'walletbalance').confirmed_balance
  },
  CLN: {
    info: (node) => { const info = cln(node, 'getinfo'); return { pubkey: info.id, height: info.blockheight, synced: !info.warning_bitcoind_sync && !info.warning_lightningd_sync }; },
    address: (node) => cln(node, 'newaddr').bech32,
    confirmedSats: (node) => cln(node, 'listfunds').outputs.filter((output) => output.status === 'confirmed').reduce((sum, output) => sum + Math.floor(output.amount_msat / 1000), 0)
  },
  ECL: {
    info: (node) => { const info = JSON.parse(eclair(node, 'getinfo')); return { pubkey: info.nodeId, height: info.blockHeight, synced: true }; },
    address: (node) => eclair(node, 'getnewaddress').replace(/"/g, ''),
    confirmedSats: (node) => JSON.parse(eclair(node, 'onchainbalance')).confirmed
  }
};
const call = (method) => (name) => cli[nodes[name].implementation][method](name);
export const nodeInfo = call('info');
export const newAddress = call('address');
export const confirmedSats = call('confirmedSats');
export const uri = (name) => nodeInfo(name).pubkey + '@' + name + ':9735';

const miningWallet = '-rpcwallet=rtldev';
export const mine = (blocks = 1) => {
  bitcoin(miningWallet, 'generatetoaddress', blocks, bitcoin(miningWallet, 'getnewaddress'));
  return +bitcoin('getblockcount');
};
export const mempoolSize = () => JSON.parse(bitcoin('getrawmempool')).length;
export const mempoolFeeRates = () => Object.values(JSON.parse(bitcoin('getrawmempool', 'true'))).map((entry) => Math.round(entry.fees.base * 100000000) / entry.vsize);
export const inMempool = () => until('a transaction to reach the mempool', () => mempoolSize() > 0, { timeout: 30000 });
export const sendCoins = (address, btc) => bitcoin(miningWallet, 'sendtoaddress', address, btc);
export const ensureMiningWallet = () => {
  if (!JSON.parse(bitcoin('listwallets')).includes('rtldev')) {
    try { bitcoin('createwallet', 'rtldev'); } catch { bitcoin('loadwallet', 'rtldev'); }
  }
};

// Tell one run's invoices, offers and amounts from an earlier run's on a fixture that was kept.
export const run = Date.now().toString(36);
export const runSats = Math.floor(Date.now() / 1000) % 9000;

// A started container's network interface gets its address a second or two later, and Chrome then drops every request in flight.
const addresses = '/proc/net/if_inet6';
const unsettled = () => existsSync(addresses) && readFileSync(addresses, 'utf8').split('\n').map((line) => line.trim().split(/\s+/)).
  some(([, , , , flags, device]) => device?.startsWith('veth') && (parseInt(flags, 16) & 0x40));
const started = async (how, service) => {
  compose([how, service]);
  await until('the network interface of ' + service, () => !unsettled(), { timeout: 30000, interval: 100 });
};

export const stopNode = (name) => compose(['stop', name]);
export const startNode = async (name) => {
  await started('start', name);
  await until(name + ' to be back', () => nodeInfo(name).synced, { timeout: 120000 });
};
export const restartRtl = async () => {
  await started('restart', 'rtl');
  await until('RTL to answer on ' + rtlUrl, async () => (await fetch(rtlUrl)).ok, { timeout: 60000 });
};
export const defaultPassword = 'password';
// What a new install has: no hash of a password yet, and the password of the sample config.
export const setDefaultPassword = async () => {
  inContainer('rtl', ['node', '-e', 'const fs = require("fs"); const file = process.env.RTL_CONFIG_PATH + "/RTL-Config.json"; const config = JSON.parse(fs.readFileSync(file, "utf8")); ' +
    'delete config.multiPassHashed; config.multiPass = "' + defaultPassword + '"; fs.writeFileSync(file, JSON.stringify(config, null, 2));']);
  await restartRtl();
};

export const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
export const until = async (what, check, { timeout = 60000, interval = 1000 } = {}) => {
  const deadline = Date.now() + timeout;
  let last = '';
  for (;;) {
    try {
      const value = await check();
      if (value) { return value; }
      last = '';
    } catch (err) {
      last = String(err.stderr || err.message || err).trim().split('\n').pop();
    }
    if (Date.now() + interval > deadline) { throw new Error('Timed out after ' + Math.round(timeout / 1000) + 's waiting for ' + what + (last ? ': ' + last : '')); }
    await sleep(interval);
  }
};
