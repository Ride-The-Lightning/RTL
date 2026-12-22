import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { afterEach, beforeEach } from 'node:test';

import { getPageSettings, savePageSettings } from '../../backend/controllers/shared/pageSettings.js';
import { Common } from '../../backend/utils/common.js';
import { Database } from '../../backend/utils/database.js';

const savedSelectedNode = Common.selectedNode;
const origDbDir = Database.dbDirectory;
let tempDir = null;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'rtl-pagesettings-'));
  Database.dbDirectory = tempDir;
  Common.selectedNode = { index: 81, lnNode: 'lnd-node', lnImplementation: 'LND', settings: { logLevel: 'ERROR' } };
});

afterEach(() => {
  Database.unloadDatabase(81, 'ps-session');
  Database.dbDirectory = origDbDir;
  Common.selectedNode = savedSelectedNode;
  rmSync(tempDir, { recursive: true, force: true });
});

const run = (fn, req) => new Promise((resolve) => {
  const out = { statusCode: null, body: null };
  out.status = (code) => { out.statusCode = code; return out; };
  out.json = (payload) => { out.body = payload; resolve(out); return out; };
  fn(req, out, null);
});

const validPageSettings = [{
  pageId: 'peers_channels',
  tables: [{
    tableId: 'open_channels',
    recordsPerPage: 10,
    sortBy: 'balancedness',
    sortOrder: 'desc',
    columnSelection: ['remote_alias', 'local_balance', 'remote_balance'],
    columnSelectionSM: ['remote_alias', 'local_balance']
  }]
}];

test('savePageSettings validates, persists, and getPageSettings reads back saved page settings', async () => {
  const session = { id: 'ps-session', selectedNode: Common.selectedNode };
  Database.loadDatabase(session);

  const initial = await run(getPageSettings, { session });
  assert.equal(initial.statusCode, 200);
  assert.deepEqual(initial.body, []);

  const saved = await run(savePageSettings, { session, body: validPageSettings });
  assert.equal(saved.statusCode, 201);
  assert.deepEqual(saved.body, validPageSettings);

  const loaded = await run(getPageSettings, { session });
  assert.equal(loaded.statusCode, 200);
  assert.deepEqual(loaded.body, validPageSettings);
});

test('savePageSettings rejects invalid page settings and both endpoints report database errors', async () => {
  const session = { id: 'ps-session', selectedNode: Common.selectedNode };
  Database.loadDatabase(session);

  const invalid = await run(savePageSettings, {
    session,
    body: [{ pageId: 'peers_channels', tables: [{ tableId: 'open_channels', columnSelection: ['only_one'], columnSelectionSM: [] }] }]
  });
  assert.equal(invalid.statusCode, 500);
  assert.match(invalid.body.error, /Column Selection \(Mobile Resolution\) should have at least 1 field/);
  assert.match(invalid.body.error, /Column Selection \(Desktop Resolution\) should have at least 2 fields/);

  const noNodeGet = await run(getPageSettings, { session: {} });
  assert.equal(noNodeGet.statusCode, 500);

  const noNodeSave = await run(savePageSettings, { session: {}, body: validPageSettings });
  assert.equal(noNodeSave.statusCode, 500);
});
