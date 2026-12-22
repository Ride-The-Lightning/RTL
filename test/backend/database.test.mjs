import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { afterEach, beforeEach } from 'node:test';

import {
  CollectionsEnum,
  Offer,
  PageSettings,
  TableSetting,
  validateDocument
} from '../../backend/models/database.model.js';
import { Common } from '../../backend/utils/common.js';
import { DatabaseAdapter, DatabaseService } from '../../backend/utils/database.js';

let tempDir = null;
const savedNodes = Common.nodes;
const savedSelectedNode = Common.selectedNode;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'rtl-db-test-'));
});

afterEach(() => {
  Common.nodes = savedNodes;
  Common.selectedNode = savedSelectedNode;
  rmSync(tempDir, { recursive: true, force: true });
});

const makeNode = (index, lnImplementation = 'CLN') => ({
  index,
  lnNode: `node-${index}`,
  lnImplementation,
  settings: { logLevel: 'ERROR' }
});

test('DatabaseService loads, inserts, finds, updates, removes, and persists documents across implementations', async () => {
  const db = new DatabaseService();
  db.dbDirectory = tempDir;

  const clnNode = makeNode(1, 'CLN');
  const lndNode = makeNode(2, 'LND');
  const eclNode = makeNode(3, 'ECL');

  db.loadDatabase({ id: 'sess-1', selectedNode: clnNode });
  db.loadDatabase({ id: 'sess-2', selectedNode: clnNode });
  db.loadDatabase({ id: 'sess-1', selectedNode: lndNode });
  db.loadDatabase({ id: 'sess-1', selectedNode: eclNode });

  assert.ok(existsSync(join(tempDir, 'node-1', 'rtldb-CLN-Offers.json')));
  assert.ok(existsSync(join(tempDir, 'node-1', 'rtldb-CLN-PageSettings.json')));
  assert.ok(existsSync(join(tempDir, 'node-2', 'rtldb-LND-PageSettings.json')));
  assert.ok(existsSync(join(tempDir, 'node-3', 'rtldb-ECL-PageSettings.json')));
  assert.equal(db.nodeDatabase[1].adapter.getSelNode().index, 1);

  const inserted = await db.insert(clnNode, CollectionsEnum.OFFERS, [{ bolt12: 'lno1a', amountMSat: 1000, title: 'Coffee' }]);
  assert.equal(inserted.length, 1);

  // Update existing document merges fields; update missing document appends.
  const merged = await db.update(clnNode, CollectionsEnum.OFFERS, { title: 'Espresso', issuer: 'Cafe' }, 'bolt12', 'lno1a');
  assert.equal(merged.amountMSat, 1000);
  assert.equal(merged.title, 'Espresso');
  assert.equal(merged.issuer, 'Cafe');

  await db.update(clnNode, CollectionsEnum.OFFERS, { bolt12: 'lno1b', amountMSat: 2000, title: 'Tea' }, 'bolt12', 'lno1b');

  const all = await db.find(clnNode, CollectionsEnum.OFFERS);
  assert.equal(all.length, 2);

  const single = await db.find(clnNode, CollectionsEnum.OFFERS, 'bolt12', 'lno1b');
  assert.equal(single.title, 'Tea');

  const onDisk = JSON.parse(readFileSync(join(tempDir, 'node-1', 'rtldb-CLN-Offers.json'), 'utf-8'));
  assert.equal(onDisk.length, 2);

  const removed = await db.remove(clnNode, CollectionsEnum.OFFERS, 'bolt12', 'lno1a');
  assert.equal(removed, 'lno1a');
  assert.equal((await db.find(clnNode, CollectionsEnum.OFFERS)).length, 1);

  await assert.rejects(() => db.remove(clnNode, CollectionsEnum.OFFERS, 'bolt12', 'lno1missing'), /not found/);

  // Unloading one of two sessions keeps the DB loaded; unloading the second removes it.
  db.unloadDatabase(1, 'unknown-session');
  assert.ok(db.nodeDatabase[1]);
  db.unloadDatabase(1, 'sess-1');
  assert.ok(db.nodeDatabase[1]);
  db.unloadDatabase(1, 'sess-2');
  assert.equal(db.nodeDatabase[1], undefined);
});

test('DatabaseService rejects operations when node config is missing or unloaded', async () => {
  const db = new DatabaseService();
  db.dbDirectory = tempDir;

  await assert.rejects(() => db.insert(null, CollectionsEnum.OFFERS, []), /Selected Node Config Not Found/);
  await assert.rejects(() => db.update(null, CollectionsEnum.OFFERS, {}, 'bolt12', 'x'), /Selected Node Config Not Found/);
  await assert.rejects(() => db.find(null, CollectionsEnum.OFFERS), /Selected Node Config Not Found/);
  await assert.rejects(() => db.remove(null, CollectionsEnum.OFFERS, 'bolt12', 'x'), /Selected Node Config Not Found/);

  assert.equal(db.saveDatabase({ index: 0 }, CollectionsEnum.OFFERS), true);
  assert.throws(() => db.saveDatabase(makeNode(99, 'CLN'), CollectionsEnum.OFFERS), /Selected Node Setup Not Found/);
});

test('DatabaseAdapter migrates legacy CLN rtldb-node-N.json and renames stale foreign-implementation files', () => {
  const legacyFile = join(tempDir, 'rtldb-node-4.json');
  writeFileSync(legacyFile, JSON.stringify({ Offers: [{ bolt12: 'lno1legacy', amountMSat: 500, title: 'Old' }] }));
  const nodeDir = join(tempDir, 'node-4');
  mkdirSync(nodeDir, { recursive: true });
  writeFileSync(join(nodeDir, 'rtldb-LND-PageSettings.json'), '[]');

  const clnNode = makeNode(4, 'CLN');
  const adapter = new DatabaseAdapter(tempDir, clnNode, 'sess-legacy');
  const offers = adapter.fetchData(CollectionsEnum.OFFERS);

  assert.equal(existsSync(legacyFile), false);
  assert.equal(offers.length, 1);
  assert.equal(offers[0].bolt12, 'lno1legacy');
  assert.ok(existsSync(join(nodeDir, 'rtldb-LND-PageSettings.json.tmp')));
});

test('DatabaseAdapter.fetchData throws on corrupt JSON on disk', () => {
  const nodeDir = join(tempDir, 'node-5');
  mkdirSync(nodeDir, { recursive: true });
  writeFileSync(join(nodeDir, 'rtldb-LND-PageSettings.json'), '{not-valid-json');

  const adapter = new DatabaseAdapter(tempDir, makeNode(5, 'LND'), 'sess-corrupt');
  assert.throws(() => adapter.fetchData(CollectionsEnum.PAGE_SETTINGS));
});

test('DatabaseService.migrateDatabase updates Eclair PageSettings columns and saves to disk', () => {
  const eclNode = makeNode(6, 'ECL');
  const nodeDir = join(tempDir, 'node-6');
  mkdirSync(nodeDir, { recursive: true });
  writeFileSync(join(nodeDir, 'rtldb-ECL-PageSettings.json'), JSON.stringify([{
    pageId: 'peers_channels',
    tables: [{
      tableId: 'open_channels',
      sortBy: 'alias',
      sortOrder: 'asc',
      columnSelection: ['alias', 'buried', 'feeRatePerKw', 'isFunder'],
      columnSelectionSM: ['alias', 'buried', 'isFunder']
    }]
  }]));

  Common.nodes = [eclNode];
  const db = new DatabaseService();
  db.dbDirectory = tempDir;
  db.migrateDatabase();

  const saved = JSON.parse(readFileSync(join(nodeDir, 'rtldb-ECL-PageSettings.json'), 'utf-8'));
  assert.deepEqual(saved[0].tables[0].columnSelection, ['alias', 'isInitiator']);
  assert.deepEqual(saved[0].tables[0].columnSelectionSM, ['alias', 'isInitiator']);
});

test('validateDocument validates Offers, PageSettings, and unknown collections', async () => {
  const db = new DatabaseService();
  const offer = new Offer('lno1valid', 1500, 'Book', 'Store', 'desc', 123);
  assert.equal(offer.bolt12, 'lno1valid');
  assert.equal(await db.validateDocument(CollectionsEnum.OFFERS, offer), true);

  assert.equal(validateDocument(CollectionsEnum.OFFERS, { amountMSat: 1, title: 't' }).isValid, false);
  assert.equal(validateDocument(CollectionsEnum.OFFERS, { bolt12: 'x', title: 't' }).isValid, false);
  assert.equal(validateDocument(CollectionsEnum.OFFERS, { bolt12: 'x', amountMSat: 1 }).isValid, false);
  assert.equal(validateDocument(CollectionsEnum.OFFERS, { bolt12: 'x', amountMSat: '100', title: 't' }).isValid, false);
  assert.equal(validateDocument('UnknownCollection', {}).isValid, false);

  const tableSetting = new TableSetting('open_channels', 10, 'alias', 'asc', ['alias', 'capacity']);
  const page = new PageSettings('peers_channels', [tableSetting]);
  assert.equal(page.pageId, 'peers_channels');

  const validPage = {
    pageId: 'peers_channels',
    tables: [{
      tableId: 'open_channels',
      sortBy: 'alias',
      sortOrder: 'asc',
      columnSelection: ['alias', 'capacity'],
      columnSelectionSM: ['alias']
    }]
  };
  assert.equal(await db.validateDocument(CollectionsEnum.PAGE_SETTINGS, validPage), true);

  const tooManyMobile = {
    tables: [{
      columnSelection: ['a'],
      columnSelectionSM: ['a', 'b', 'c', 'd']
    }]
  };
  await assert.rejects(() => db.validateDocument(CollectionsEnum.PAGE_SETTINGS, tooManyMobile), /Page ID is mandatory/);
  const invalidRes = validateDocument(CollectionsEnum.PAGE_SETTINGS, tooManyMobile);
  assert.equal(invalidRes.isValid, false);
  assert.match(invalidRes.error, /Table ID is mandatory/);
  assert.match(invalidRes.error, /maximum 3 fields/);
  assert.match(invalidRes.error, /at least 2 fields/);
});
