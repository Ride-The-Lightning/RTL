import { step } from './app.mjs';
import { stepsOf, table } from './plan.mjs';

// The Playwright tests of one table in plan.mjs, one for each column: a spec declares `test(title, details, ...)` for each, and every step it runs is one cell.
// `part` names the steps a test covers when a column is split over several tests; `pick` takes some of the columns.
export const cases = (tableId, { part, pick } = {}) => {
  const entry = table(tableId);
  return entry.columns.filter((column) => !pick || pick.includes(column.id)).map((column, index) => ({
    column,
    index,
    title: entry.steps ? column.where + (part ? ', ' + part : '') : column.title,
    details: { annotation: { type: 'e2e', description: [tableId, column.id, part].filter(Boolean).join(':') } },
    steps: Object.fromEntries(stepsOf(entry, column).filter((candidate) => !part || candidate.part === part).map((candidate) => [candidate.id, candidate]))
  })).filter((entry) => Object.keys(entry.steps).length);
};
export const titleOf = (tableId) => table(tableId).title;

// For steps that do not build on each other: one that fails does not stop the next, and the test fails once all have run.
export const apart = (page) => {
  const failures = [];
  return {
    step: (entry, body) => (entry ? step(page, entry, body, { screenshot: true }).catch(async (err) => {
      failures.push(err);
      await page.reload().catch(() => {});
    }) : null),
    done: () => { if (failures.length) { throw failures[0]; } }
  };
};
