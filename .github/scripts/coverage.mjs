#!/usr/bin/env node
// Runs the backend and frontend tests with coverage and prints a summary of each.
// Usage: npm run coverage [-- backend|frontend]
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// Outside the repo: lint walks an HTML report left in coverage/.
const out = join(tmpdir(), 'rtl-coverage');
const only = process.argv[2];
if (only && only !== 'backend' && only !== 'frontend') {
  console.error('Usage: npm run coverage [-- backend|frontend]');
  process.exit(2);
}

const run = (args, env) => spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } }).status === 0;
const posix = (file) => file.split(sep).join('/');
const sources = (dir) => readdirSync(join(root, dir), { recursive: true }).map((file) => posix(join(dir, file))).
  filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts') && !file.endsWith('.d.ts')).sort();

const counters = ['LH', 'LF', 'BRH', 'BRF', 'FNH', 'FNF'];
const readLcov = (file, prefix) => (existsSync(file) ? readFileSync(file, 'utf8').split('end_of_record') : []).flatMap((record) => {
  const name = (/^SF:(.*)$/m).exec(record);
  const path = name ? posix(relative(root, resolve(root, name[1].trim()))) : '';
  const counts = counters.map((key) => +((new RegExp('^' + key + ':(\\d+)', 'm')).exec(record)?.[1] || 0));
  return path.startsWith(prefix) ? [{ path, counts }] : [];
});

const backend = () => {
  const lcov = join(out, 'backend.lcov');
  const preload = join(out, 'exit-on-sigterm.cjs');
  // The tests stop the rtl.js servers they start with SIGTERM, and a process killed by a signal writes no coverage.
  writeFileSync(preload, 'process.on(\'SIGTERM\', () => process.exit(0));\n');
  const tests = readdirSync(join(root, 'test', 'backend')).filter((file) => file.endsWith('.test.mjs')).map((file) => join('test', 'backend', file));
  const passed = run([join('node_modules', 'typescript', 'bin', 'tsc'), '--project', './server/tsconfig.server.json']) &&
    run(['--test', '--experimental-test-coverage', '--test-reporter=dot', '--test-reporter-destination=stdout', '--test-reporter=lcov', '--test-reporter-destination=' + lcov, ...tests],
      { NODE_OPTIONS: [process.env.NODE_OPTIONS, '--require=' + JSON.stringify(preload)].filter(Boolean).join(' ') });
  const files = readLcov(lcov, 'backend/').map((file) => ({ ...file, path: file.path.replace(/^backend\//, 'server/').replace(/\.js$/, '.ts') }));
  return { title: 'Backend', passed, files, all: sources('server') };
};

const frontend = () => {
  const report = join(out, 'frontend');
  const karmaConfig = join(out, 'karma.conf.cjs');
  writeFileSync(karmaConfig, [
    'const base = require(' + JSON.stringify(join(root, 'karma.conf.cjs')) + ');',
    'module.exports = function (config) {',
    '  base(config);',
    '  config.set({',
    '    basePath: ' + JSON.stringify(root) + ',',
    '    reporters: [\'dots\'],',
    '    client: { captureConsole: false },',
    '    coverageReporter: { dir: ' + JSON.stringify(report) + ', subdir: \'.\', reporters: [{ type: \'lcovonly\' }, { type: \'html\' }] }',
    '  });',
    '};',
    ''
  ].join('\n'));
  const passed = run([join('node_modules', '@angular', 'cli', 'bin', 'ng.js'), 'test', '--watch=false', '--browsers=ChromeHeadlessTest', '--code-coverage', '--karma-config=' + karmaConfig]);
  return { title: 'Frontend', passed, files: readLcov(join(report, 'lcov.info'), 'src/'), all: sources('src'), html: join(report, 'index.html') };
};

const totals = (files) => counters.map((key, idx) => files.reduce((sum, file) => sum + file.counts[idx], 0));
const percent = (hit, found) => (found ? (100 * hit / found).toFixed(1) + '%' : 'n/a');
const row = (label, files) => {
  const total = totals(files);
  const cells = [0, 2, 4].map((idx) => percent(total[idx], total[idx + 1]).padStart(6) + '  ' + (total[idx] + '/' + total[idx + 1]).padEnd(11));
  return (label.padEnd(20) + String(files.length).padStart(5) + '   ' + cells.join('  ')).trimEnd();
};

const table = ({ title, passed, files, all }) => {
  const lines = [title.padEnd(20) + 'files   ' + ['lines', 'branches', 'functions'].map((name) => name.padEnd(19)).join('  ').trimEnd()];
  if (!files.length) { return lines.concat('No coverage was written. Run the tests on their own to see why.').join('\n'); }
  const groups = new Map();
  files.forEach((file) => {
    const group = file.path.split('/').slice(1, -1).slice(0, 2).join('/') || '(top level)';
    groups.set(group, [...(groups.get(group) || []), file]);
  });
  [...groups].sort(([a], [b]) => a.localeCompare(b)).forEach(([group, members]) => lines.push(row(group, members)));
  lines.push(row('Total', files));
  const unloaded = all.filter((path) => !files.some((file) => file.path === path));
  if (unloaded.length) { lines.push('', 'Never loaded by a test, so not counted above (' + unloaded.length + '):', ...unloaded.map((path) => '  ' + path)); }
  if (!passed) { lines.push('', title + ' tests failed, so these figures come from a failing run.'); }
  return lines.join('\n');
};

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const results = [backend, frontend].filter((side) => !only || side.name === only).map((side) => side());
const tables = results.map(table).join('\n\n');
const figures = results.filter((result) => result.files.length).map(({ title, files }) => {
  const total = totals(files);
  return title.toLowerCase() + ' ' + percent(total[0], total[1]) + ' of lines and ' + percent(total[2], total[3]) + ' of branches';
});
const headline = figures.length ? 'Test coverage: ' + figures.join(', ') + '.' : 'Test coverage: not measured.';
console.log('\n' + tables + '\n\n' + headline);
results.filter((result) => result.html && existsSync(result.html)).forEach((result) => console.log('Line-by-line report: ' + result.html));
if (process.env.GITHUB_STEP_SUMMARY) { appendFileSync(process.env.GITHUB_STEP_SUMMARY, '### ' + headline + '\n\n```\n' + tables + '\n```\n'); }
process.exit(results.every((result) => result.passed) ? 0 : 1);
