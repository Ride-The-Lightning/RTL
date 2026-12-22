#!/usr/bin/env node
// Runs the end-to-end suite (test/e2e) against its own copy of the docker/ fixture and reports the result.
// Usage: npm run e2e [-- --fresh] [--no-build] [--stop <service>] [--headed | --ui | --debug] [other Playwright options]
// Exit code: 0 passed or warnings only, 1 an error (same-implementation pair, single-node check or RTL check), 2 the fixture did not come up.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  compose, confirmedSats, ensureMiningWallet, env, bitcoin, mine, newAddress, nodeInfo, nodes, outDir, resultFile, root, rtlUrl, sendCoins, until
} from '../../test/e2e/fixture.mjs';
import { flowSteps, pairTitle, rtlChecks, singleSteps } from '../../test/e2e/plan.mjs';
import { emptyResult, writeResult } from '../../test/e2e/reporter.mjs';

const own = ['--fresh', '--no-build'];
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const stopAt = args.indexOf('--stop');
const stopped = stopAt < 0 ? [] : (args[stopAt + 1] || '').split(',').filter(Boolean);
const playwrightArgs = args.filter((arg, idx) => !own.includes(arg) && (stopAt < 0 || (idx !== stopAt && idx !== stopAt + 1)));
const interactive = flag('--ui');
const say = (text) => console.log('\n==> ' + text);
const run = (command, commandArgs, options = {}) => spawnSync(command, commandArgs, { cwd: root, stdio: 'inherit', ...options }).status;
const readResult = () => { try { return JSON.parse(readFileSync(resultFile, 'utf8')); } catch { return null; } };
const columns = (result) => [
  ...Object.values(result.flows).map((column) => ({ ...column, where: pairTitle(column.id) + ' (' + column.from + ' -> ' + column.to + ')', stepList: flowSteps })),
  ...Object.values(result.single).map((column) => ({ ...column, where: column.id + ' (' + column.node + ')', stepList: singleSteps })),
  ...rtlChecks.map((check) => ({ ...result.rtl?.[check.id], where: 'RTL, ' + check.title, stepList: check.steps }))
];
const cells = (result) => columns(result).flatMap((column) => column.stepList.map((step) => ({ where: column.where + ': ' + step.title, ...column.steps?.[step.id] })));
const fundSats = 100000000;

const build = () => {
  if (flag('--no-build')) {
    if (!existsSync(join(root, 'backend', 'utils', 'app.js')) || !existsSync(join(root, 'frontend', 'index.html'))) {
      console.error('--no-build needs an existing build: run npm run buildbackend and npm run buildfrontend first.');
      process.exit(2);
    }
    return;
  }
  say('Building this checkout (backend/ and frontend/)');
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  if (run(npm, ['run', 'buildbackend']) !== 0 || run(npm, ['run', 'buildfrontend']) !== 0) {
    console.error('The build failed, so there is nothing to test.');
    process.exit(1);
  }
};

// Kept only after a run that finished with nothing failed: a flow that stopped half way can leave a channel that blocks the next open.
const startFixture = async () => {
  const previous = readResult();
  const clean = previous?.fixture.state === 'up' && !previous.unfinished && cells(previous).every((cell) => ['passed', 'not-run'].includes(cell.status));
  const exists = compose(['ps', '--all', '--quiet']).trim() !== '';
  if (exists && (flag('--fresh') || !clean)) {
    say('Discarding the ' + env.COMPOSE_PROJECT_NAME + ' fixture' + (flag('--fresh') ? '' : ': the last run did not leave it clean'));
    compose(['down', '--volumes', '--remove-orphans'], { stdio: 'inherit' });
  }
  writeResult({ ...emptyResult(), fixture: { state: 'starting', message: '' } });
  say('Starting the ' + env.COMPOSE_PROJECT_NAME + ' fixture (' + rtlUrl + ')');
  compose(['up', '--detach'], { stdio: 'inherit' });
  // A fresh container, so that RTL runs the build made above and its coverage starts empty.
  compose(['up', '--detach', '--force-recreate', '--no-deps', 'rtl'], { stdio: 'inherit' });

  await until('bitcoind to answer', () => bitcoin('getblockchaininfo'), { timeout: 90000 });
  ensureMiningWallet();
  const short = 101 - bitcoin('getblockcount');
  // One fresh block at least: LND calls itself out of sync once the chain tip is a few hours old.
  const height = mine(Math.max(short, 1));
  const names = Object.keys(nodes);
  for (const name of names) {
    await until(name + ' to reach block ' + height, () => { const info = nodeInfo(name); return info.synced && info.height >= height; }, { timeout: 180000 });
  }
  const poor = names.filter((name) => confirmedSats(name) < fundSats / 2);
  if (poor.length) {
    say('Funding ' + poor.join(', '));
    poor.forEach((name) => sendCoins(newAddress(name), fundSats / 100000000));
    mine(6);
    for (const name of poor) { await until(name + ' to see its funds', () => confirmedSats(name) >= fundSats / 2, { timeout: 120000 }); }
  }
  await until('RTL to answer on ' + rtlUrl, async () => (await fetch(rtlUrl)).ok, { timeout: 90000 });
};

// rtl.js writes its V8 coverage when it exits, so RTL is stopped, the files are copied out, and it is started again.
const collectBackendCoverage = () => {
  const target = join(outDir, 'backend-v8');
  rmSync(target, { recursive: true, force: true });
  try {
    compose(['stop', 'rtl']);
    spawnSync('docker', ['cp', env.COMPOSE_PROJECT_NAME + '_rtl:/tmp/e2e-v8', target], { stdio: 'ignore' });
    compose(['start', 'rtl']);
  } catch (err) {
    console.log('Backend coverage of the run was not collected: ' + String(err.message).split('\n')[0]);
  }
};

const annotate = (result) => {
  const escape = (text) => text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  const findings = cells(result).filter((cell) => cell.status === 'failed' || cell.status === 'warning');
  if (process.env.GITHUB_ACTIONS) {
    findings.forEach((cell) => {
      const message = (cell.shown ? 'RTL showed: ' + cell.shown + '\n' : '') + cell.error;
      console.log('::' + (cell.status === 'failed' ? 'error' : 'warning') + ' title=' + escape('End-to-end, ' + cell.where) + '::' + escape(message));
    });
  }
  if (process.env.GITHUB_OUTPUT) { appendFileSync(process.env.GITHUB_OUTPUT, 'findings=' + (findings.length > 0) + '\n'); }
  return findings;
};

build();
mkdirSync(outDir, { recursive: true });
try {
  await startFixture();
} catch (err) {
  const message = String(err.stderr || err.message || err).trim();
  writeResult({ ...emptyResult(), fixture: { state: 'failed', message } });
  console.error('\nThe fixture did not come up, so no test ran: ' + message);
  try {
    compose(['ps', '--all'], { stdio: 'inherit' });
    compose(['logs', '--tail', '30'], { stdio: 'inherit' });
  } catch { /* docker itself may be what is missing */ }
  if (process.env.GITHUB_ACTIONS) { console.log('::error title=End-to-end fixture did not come up::' + message.replace(/\r?\n/g, '%0A')); }
  if (process.env.GITHUB_OUTPUT) { appendFileSync(process.env.GITHUB_OUTPUT, 'findings=false\n'); }
  run(process.execPath, [join('.github', 'scripts', 'coverage.mjs'), 'e2e']);
  process.exit(2);
}

writeResult({ ...emptyResult(), unfinished: true });
if (stopped.length) {
  say('Stopping ' + stopped.join(', ') + ', to see how the failure is reported');
  compose(['stop', ...stopped], { stdio: 'inherit' });
}
say('Running the suite' + (playwrightArgs.length ? ' (' + playwrightArgs.join(' ') + ')' : ''));
const status = run(process.execPath, [join('node_modules', '@playwright', 'test', 'cli.js'), 'test', '--config', join('test', 'e2e', 'playwright.config.mjs'), ...playwrightArgs]);
// In UI mode the flows are run by hand and Playwright writes no result.
if (interactive) { process.exit(0); }
collectBackendCoverage();

const result = readResult();
run(process.execPath, [join('.github', 'scripts', 'coverage.mjs'), 'e2e']);
const findings = annotate(result);
const errors = findings.filter((cell) => cell.status === 'failed').length;
// Playwright also exits non-zero for a failure that is only a warning here, so its status counts only when no step explains it.
const broke = status !== 0 && !findings.length;
if (broke) {
  console.error('\nPlaywright stopped with status ' + status + ' and no step failed: its output above says why.');
  if (process.env.GITHUB_ACTIONS) { console.log('::error title=End-to-end suite did not run::Playwright stopped with status ' + status + ' before any step failed.'); }
}
console.log('The HTML report, and a screenshot and a trace of each flow that failed, are in ' + outDir + '.');
process.exit(errors || broke ? 1 : 0);
