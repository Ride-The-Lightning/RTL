#!/usr/bin/env node
// Runs the backend and frontend tests with coverage and prints a summary of each, then the result of the last npm run e2e.
// Usage: npm run coverage [-- backend|frontend|e2e]
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// Outside the repo: lint walks an HTML report left in coverage/.
const out = join(tmpdir(), 'rtl-coverage');
const e2eOut = process.env.RTL_E2E_OUT || join(tmpdir(), 'rtl-e2e');
const only = process.argv[2];
if (only && !['backend', 'frontend', 'e2e'].includes(only)) {
  console.error('Usage: npm run coverage [-- backend|frontend|e2e]');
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

// Counts raw V8 coverage the way node --test does for the backend figure, so the two can be compared.
const readV8 = (dir, urlPrefix) => {
  const files = new Map();
  (existsSync(dir) ? readdirSync(dir) : []).filter((name) => name.endsWith('.json')).forEach((name) => {
    JSON.parse(readFileSync(join(dir, name), 'utf8')).result.filter((script) => script.url.startsWith(urlPrefix)).forEach((script) => {
      const path = 'backend/' + script.url.slice(urlPrefix.length);
      if (!existsSync(join(root, path))) { return; }
      let offset = 0;
      const lines = readFileSync(join(root, path), 'utf8').split(/(?<=\n)/).map((text) => {
        const start = offset;
        offset += text.length;
        const end = offset - ((/\r?\n$/).exec(text)?.[0].length || 0);
        return { start, end, count: start === end ? 1 : 0 };
      });
      const seen = files.get(path) || { lines: lines.map(() => 0), branches: new Map(), functions: new Map() };
      script.functions.forEach((fn, index) => {
        fn.ranges.forEach((range) => {
          for (let idx = lines.findIndex((line) => line.start >= range.startOffset); idx >= 0 && idx < lines.length && lines[idx].end <= range.endOffset; idx++) { lines[idx].count = range.count; }
          const key = range.startOffset + '-' + range.endOffset;
          if (fn.isBlockCoverage) { seen.branches.set(key, (seen.branches.get(key) || 0) + range.count); }
        });
        if (index > 0 && fn.ranges.length) { seen.functions.set(index, (seen.functions.get(index) || 0) + fn.ranges[0].count); }
      });
      lines.forEach((line, idx) => { seen.lines[idx] += line.count; });
      files.set(path, seen);
    });
  });
  const hit = (values) => [values.filter((count) => count > 0).length, values.length];
  return [...files].map(([path, seen]) => ({ path: path.replace(/^backend\//, 'server/').replace(/\.js$/, '.ts'), counts: [...hit(seen.lines), ...hit([...seen.branches.values()]), ...hit([...seen.functions.values()])] })).
    sort((a, b) => a.path.localeCompare(b.path));
};

const e2e = () => {
  const file = join(e2eOut, 'results.json');
  if (!existsSync(file)) { return { headline: 'End-to-end: no result. npm run e2e produces one (it needs Docker).', text: '' }; }
  const result = JSON.parse(readFileSync(file, 'utf8'));
  if (result.fixture.state !== 'up') { return { headline: 'End-to-end: the fixture did not come up, so no test ran. ' + result.fixture.message.split('\n')[0], text: '' }; }
  const word = { passed: 'passed', warning: 'WARNING', failed: 'FAILED', skipped: 'skipped', 'not-run': 'not run', 'not-covered': 'not covered' };
  const short = (id) => id.replace('-', '>');
  const matrix = (title, steps, columns) => {
    const widths = columns.map((column) => Math.max(short(column.id).length, ...steps.map((step) => word[column.steps[step.id].status].length)) + 2);
    const label = Math.max(title.length, ...steps.map((step) => step.title.length)) + 2;
    return [title.padEnd(label) + columns.map((column, idx) => short(column.id).padEnd(widths[idx])).join('').trimEnd(),
      ...steps.map((step) => step.title.padEnd(label) + columns.map((column, idx) => word[column.steps[step.id].status].padEnd(widths[idx])).join('').trimEnd())].join('\n');
  };
  const uncovered = result.notCovered.map((pair) => ({ ...pair, steps: Object.fromEntries(result.flowSteps.map((step) => [step.id, { status: 'not-covered' }])) }));
  const flows = Object.values(result.flows).map((column) => ({ ...column, where: column.title + ' (' + column.from + ' -> ' + column.to + ')', stepList: result.flowSteps }));
  const single = Object.values(result.single).map((column) => ({ ...column, where: column.title + ' (' + column.node + ')', stepList: result.singleSteps }));
  const checks = result.rtlChecks.map((check) => ({ ...result.rtl[check.id], where: 'RTL, ' + check.title, stepList: check.steps }));
  const all = [...flows, ...single, ...checks];
  const list = (title, columns) => {
    const rows = columns.flatMap((column) => column.stepList.map((step, idx) => [idx ? '' : column.title, step.title, word[column.steps[step.id].status]]));
    const widths = [0, 1].map((idx) => Math.max(...rows.map((row) => row[idx].length)) + 2);
    return [title, ...rows.map((row) => row[0].padEnd(widths[0]) + row[1].padEnd(widths[1]) + row[2])].join('\n');
  };
  const findings = all.flatMap((column) => column.stepList.filter((step) => ['failed', 'warning'].includes(column.steps[step.id].status)).map((step) => {
    const cell = column.steps[step.id];
    return [word[cell.status] + '  ' + column.where + ', ' + step.title, ...(cell.shown ? ['RTL showed: ' + cell.shown] : []), ...cell.error.split('\n'), ...(column.attachments || [])].join('\n    ');
  }));
  const count = (status) => all.flatMap((column) => Object.values(column.steps)).filter((cell) => cell.status === status).length;
  const ran = all.filter((column) => Object.values(column.steps).some((cell) => cell.status !== 'not-run')).length;
  const covered = readV8(join(e2eOut, 'backend-v8'), 'file:///RTL/backend/');
  const figure = totals(covered);
  const lines = [
    matrix('Channel and payment', result.flowSteps, [...flows, ...uncovered]), '',
    matrix('One node', result.singleSteps, single), '',
    list('RTL', checks), '',
    'Run of ' + (result.commit || 'an unknown commit') + (result.uncommitted ? ' with uncommitted changes' : '') + ', finished ' + result.finishedAt + '.',
    'A column is the implementation that opens the channel and pays > the one that receives. WARNING is a failure between two',
    'implementations and does not fail the run; FAILED is one between two nodes of one implementation, on one node or in',
    'RTL itself, and does. skipped: an earlier step of that flow failed.',
    'not covered: ' + [...new Set(result.notCovered.map((pair) => pair.reason))].join('; ') + '.',
    ...(findings.length ? ['', ...findings] : []),
    ...(covered.length ? ['', table({ title: 'Backend, end-to-end', passed: true, files: covered, all: [] }),
      'Measured on the RTL the suite drove. It is not part of the unit-test figures.'] : [])
  ];
  const headline = 'End-to-end: ' + ran + ' of ' + all.length + ' flows ran, ' + count('failed') + ' error' + (count('failed') === 1 ? '' : 's') + ', ' + count('warning') + ' warning' + (count('warning') === 1 ? '' : 's') + '.' +
      (covered.length ? ' Backend coverage of the run: ' + percent(figure[0], figure[1]) + ' of lines and ' + percent(figure[2], figure[3]) + ' of branches.' : '');
  return { headline, text: lines.join('\n') };
};

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const results = [backend, frontend].filter((side) => (only ? side.name === only : true)).map((side) => side());
const tables = results.map(table).join('\n\n');
const figures = results.filter((result) => result.files.length).map(({ title, files }) => {
  const total = totals(files);
  return title.toLowerCase() + ' ' + percent(total[0], total[1]) + ' of lines and ' + percent(total[2], total[3]) + ' of branches';
});
const headline = figures.length ? 'Test coverage: ' + figures.join(', ') + '.' : 'Test coverage: not measured.';
const endToEnd = !only || only === 'e2e' ? e2e() : null;
if (results.length) {
  console.log('\n' + tables + '\n\n' + headline);
  results.filter((result) => result.html && existsSync(result.html)).forEach((result) => console.log('Line-by-line report: ' + result.html));
}
if (endToEnd) { console.log('\n' + (endToEnd.text ? endToEnd.text + '\n\n' : '') + endToEnd.headline); }
if (process.env.GITHUB_STEP_SUMMARY) {
  const block = (title, body) => '### ' + title + '\n\n' + (body ? '```\n' + body + '\n```\n' : '');
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, (results.length ? block(headline, tables) : '') + (endToEnd && (only === 'e2e' || endToEnd.text) ? block(endToEnd.headline, endToEnd.text) : ''));
}
process.exit(results.every((result) => result.passed) ? 0 : 1);
