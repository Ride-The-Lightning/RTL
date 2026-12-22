import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { resultFile, root } from './fixture.mjs';
import { flowSteps, notCovered, pairs, pairSeverity, pairTitle, rtlChecks, singleNodes, singleSteps } from './plan.mjs';

const plain = (text) => String(text || '').replace(/\u001b\[[0-9;]*m/g, '').trim();
const git = (...args) => { try { return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim(); } catch { return ''; } };

export const emptyResult = () => ({
  commit: git('rev-parse', '--short', 'HEAD'),
  uncommitted: git('status', '--porcelain') !== '',
  startedAt: new Date().toISOString(),
  fixture: { state: 'up', message: '' },
  flowSteps,
  singleSteps,
  rtlChecks,
  flows: Object.fromEntries(pairs.map((pair) => [pair.id, { ...pair, title: pairTitle(pair.id), severity: pairSeverity(pair.id), steps: Object.fromEntries(flowSteps.map((step) => [step.id, { status: 'not-run' }])) }])),
  single: Object.fromEntries(singleNodes.map((single) => [single.id, { ...single, title: single.id, severity: 'error', steps: Object.fromEntries(singleSteps.map((step) => [step.id, { status: 'not-run' }])) }])),
  rtl: Object.fromEntries(rtlChecks.map((check) => [check.id, { id: check.id, title: check.title, severity: 'error', steps: Object.fromEntries(check.steps.map((step) => [step.id, { status: 'not-run' }])) }])),
  notCovered: notCovered.map((pair) => ({ ...pair, title: pairTitle(pair.id) }))
});

export const writeResult = (result) => {
  mkdirSync(dirname(resultFile), { recursive: true });
  writeFileSync(resultFile, JSON.stringify({ ...result, finishedAt: new Date().toISOString() }, null, 2) + '\n');
};

export default class MatrixReporter {
  constructor() { this.result = emptyResult(); }

  onTestEnd(test, result) {
    const [kind, id] = (test.annotations.find((annotation) => annotation.type === 'e2e')?.description || '').split(':');
    const column = { flow: this.result.flows, single: this.result.single, rtl: this.result.rtl }[kind]?.[id];
    if (!column || result.status === 'skipped') { return; }
    const failedAs = column.severity === 'warning' ? 'warning' : 'failed';
    const shown = new Map(result.annotations.filter((annotation) => annotation.type === 'rtl-message').map((annotation) => annotation.description.split(/\n(.*)/s)));
    const ran = new Map(result.steps.filter((step) => step.category === 'test.step').map((step) => [step.title, step]));
    let broken = false;
    (kind === 'flow' ? flowSteps : kind === 'single' ? singleSteps : rtlChecks.find((check) => check.id === id).steps).forEach((step) => {
      const done = ran.get(step.title);
      if (broken) {
        column.steps[step.id] = { status: 'skipped' };
      } else if (done && !done.error) {
        column.steps[step.id] = { status: 'passed', seconds: Math.round(done.duration / 100) / 10 };
      } else if (done || result.status !== 'passed') {
        // A test that stopped without a failed step (a hook, the test's own time limit) is charged to the step it stopped at.
        broken = true;
        column.steps[step.id] = { status: failedAs, error: plain((done?.error || result.errors[0] || {}).message).split('\n').slice(0, 6).join('\n'), shown: shown.get(step.id) || '' };
      }
    });
    const attachments = result.attachments.filter((attachment) => attachment.path).map((attachment) => attachment.path);
    if (broken && attachments.length) { column.attachments = attachments; }
  }

  onEnd() { writeResult(this.result); }
}
