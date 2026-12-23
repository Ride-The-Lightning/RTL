import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { resultFile, root } from './fixture.mjs';
import { applies, stepsOf, tables } from './plan.mjs';

const plain = (text) => String(text || '').replace(/\u001b\[[0-9;]*m/g, '').trim();
const git = (...args) => { try { return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim(); } catch { return ''; } };
const named = ({ id, title, part }) => ({ id, title, part });

// A cell is 'none' where the column has no such step, and 'not-run' until a test fills it in.
export const emptyResult = () => ({
  commit: git('rev-parse', '--short', 'HEAD'),
  uncommitted: git('status', '--porcelain') !== '',
  startedAt: new Date().toISOString(),
  fixture: { state: 'up', message: '' },
  tables: tables.map((entry) => ({
    id: entry.id,
    title: entry.title,
    ...(entry.steps ? { steps: entry.steps.map(named) } : {}),
    columns: entry.columns.map((column) => ({
      id: column.id,
      title: column.title,
      where: column.where,
      severity: column.severity,
      steps: stepsOf(entry, column).map(named),
      cells: Object.fromEntries((entry.steps || column.steps).map((step) => [step.id, { status: applies(step, column) ? 'not-run' : 'none' }]))
    }))
  }))
});

export const writeResult = (result) => {
  mkdirSync(dirname(resultFile), { recursive: true });
  writeFileSync(resultFile, JSON.stringify({ ...result, finishedAt: new Date().toISOString() }, null, 2) + '\n');
};

export default class MatrixReporter {
  constructor() { this.result = emptyResult(); }

  onTestEnd(test, result) {
    const [tableId, columnId, part] = (test.annotations.find((annotation) => annotation.type === 'e2e')?.description || '').split(':');
    const column = this.result.tables.find((entry) => entry.id === tableId)?.columns.find((candidate) => candidate.id === columnId);
    if (!column || result.status === 'skipped') { return; }
    const failedAs = column.severity === 'warning' ? 'warning' : 'failed';
    const shown = new Map(result.annotations.filter((annotation) => annotation.type === 'rtl-message').map((annotation) => annotation.description.split(/\n(.*)/s)));
    const ran = new Map(result.steps.filter((step) => step.category === 'test.step').map((step) => [step.title, step]));
    const failure = (error, id) => ({ status: failedAs, error: plain((error || {}).message).split('\n').slice(0, 6).join('\n'), shown: shown.get(id) || '' });
    let broken = false;
    column.steps.filter((step) => !part || step.part === part).forEach((step) => {
      const done = ran.get(step.title);
      if (done && !done.error) {
        column.cells[step.id] = { status: 'passed', seconds: Math.round(done.duration / 100) / 10 };
      } else if (done) {
        broken = true;
        column.cells[step.id] = failure(done.error, step.id);
      } else if (broken) {
        column.cells[step.id] = { status: 'skipped' };
      } else if (result.status !== 'passed') {
        // A test that stopped without a failed step (a hook, the test's own time limit) is charged to the step it stopped at.
        broken = true;
        column.cells[step.id] = failure(result.errors[0], step.id);
      }
    });
    const attachments = result.attachments.filter((attachment) => attachment.path).map((attachment) => attachment.path);
    if (broken && attachments.length) { column.attachments = [...(column.attachments || []), ...attachments]; }
  }

  onEnd() { writeResult(this.result); }
}
