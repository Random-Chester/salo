import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const DATA_FILE = path.resolve('data/db.store-test.json');
process.env.SALO_DATA_FILE = DATA_FILE;

const legacy = {
  businesses: [
    {
      business: {
        id: 'b1',
        name: 'Legacy Carinderia',
        type: 'food',
        headcount: 7,
        region: 'R6',
        minWageCentavos: null,
        cutoffDays: 15,
        restDay: 0,
        smsCapCentavos: 15_000,
        smsEnabled: true,
        escalationMinutes: 15,
        honorExemptPremiums: false,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      secret: 'test-secret',
      staff: [
        {
          id: 'p1',
          name: 'Ana Reyes',
          mobile: '09170000000',
          dailyRateCentavos: 50_000,
          restDay: null,
          roles: ['Barista'],
          unavailableWeekdays: [],
          active: true,
          hiredAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      shifts: [],
      offers: [],
      holidays: [{ date: '2026-01-01', name: 'New Year’s Day', kind: 'regular' }],
      notifications: [{ id: 'n1', shiftId: null, staffId: 'p1', channel: 'sms', provider: 'mock', body: 'x', createdAt: '2026-01-01T00:00:00.000Z' }],
      ledger: { '2026-01': { sent: 3, costCentavos: 168 } },
    },
  ],
  activeBusinessId: 'b1',
  rulesVersion: 'test',
};

fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
fs.writeFileSync(DATA_FILE, JSON.stringify(legacy, null, 2));

const { loadDb, saveDb, MissingBoardStorage, resolveStorage } = await import('./store.ts');
const BACKUP_FILE = `${DATA_FILE}.bak`;
const BACKUP2_FILE = `${DATA_FILE}.bak2`;

test('only a deployment with no board store refuses, and its message names the variables', () => {
  assert.throws(() => resolveStorage({ VERCEL: '1' }), MissingBoardStorage);
  assert.throws(() => resolveStorage({ VERCEL: '1', VERCEL_ENV: 'preview' }), /KV_REST_API_URL and KV_REST_API_TOKEN/);

  assert.doesNotThrow(() =>
    resolveStorage({ VERCEL: '1', KV_REST_API_URL: 'https://kv.invalid', KV_REST_API_TOKEN: 't' })
  );
  assert.doesNotThrow(() => resolveStorage({ VERCEL: '1', VERCEL_ENV: 'development' }), 'vercel dev keeps a disk');
  assert.doesNotThrow(() => resolveStorage({}), 'a local run keeps the JSON file');
});

test('loading strips retired fields and leaves the real data alone', async () => {
  const store = (await loadDb()).businesses[0];

  assert.deepEqual(Object.keys(store).sort(), ['business', 'holidays', 'offers', 'secret', 'shifts', 'staff']);
  assert.deepEqual(Object.keys(store.business).sort(), [
    'createdAt',
    'cutoffDays',
    'headcount',
    'honorExemptPremiums',
    'id',
    'minWageCentavos',
    'name',
    'region',
    'restDay',
    'type',
  ]);

  assert.equal(store.staff[0].name, 'Ana Reyes');
  assert.equal(store.staff[0].mobile, '09170000000');
  assert.deepEqual(store.holidays, [{ date: '2026-01-01', name: 'New Year’s Day', kind: 'regular' }]);

  const onDisk = fs.readFileSync(DATA_FILE, 'utf8');
  assert.ok(!onDisk.includes('smsCapCentavos'), 'sms fields are gone from the file');
  assert.ok(!onDisk.includes('ledger'), 'ledger is gone from the file');
  assert.ok(!onDisk.includes('notifications'), 'message log is gone from the file');
  assert.ok(onDisk.includes('09170000000'), 'staff data survived the rewrite');
});

/** What a saved board file looks like, typed enough for these assertions. */
interface SavedBoard {
  businesses: Array<{ business: { name: string } }>;
}

const readSaved = (file: string): SavedBoard => JSON.parse(fs.readFileSync(file, 'utf8')) as SavedBoard;

test('a save swaps the board in whole and keeps the previous one as a backup', async () => {
  const db = await loadDb();
  const before = db.businesses[0].business.name;
  db.businesses[0].business.name = 'Second Board';
  await saveDb(db);

  assert.equal(readSaved(DATA_FILE).businesses[0].business.name, 'Second Board');
  assert.equal(readSaved(BACKUP_FILE).businesses[0].business.name, before);
  assert.equal(fs.existsSync(`${DATA_FILE}.${process.pid}.tmp`), false, 'no temp file is left behind');
});

test('a torn board file is replaced by the backup, not by demo data', async () => {
  fs.writeFileSync(DATA_FILE, '{"businesses": [{"business": {"id": "b1"'); // a write cut short

  const db = await loadDb();

  assert.equal(db.businesses[0].business.name, 'Legacy Carinderia', 'the last complete board comes back');
  assert.equal(
    readSaved(DATA_FILE).businesses[0].business.name,
    'Legacy Carinderia',
    'the good board is written back to the main file'
  );
  assert.ok(fs.existsSync(`${DATA_FILE}.corrupt`), 'the torn file is set aside, not silently dropped');
});

test('a second save keeps the board from before the last one one more generation back', async () => {
  const db = await loadDb();
  for (const name of ['Gen One', 'Gen Two', 'Gen Three']) {
    db.businesses[0].business.name = name;
    await saveDb(db);
  }

  const nameIn = (file: string) => readSaved(file).businesses[0].business.name;
  assert.equal(nameIn(DATA_FILE), 'Gen Three');
  assert.equal(nameIn(BACKUP_FILE), 'Gen Two');
  assert.equal(nameIn(BACKUP2_FILE), 'Gen One', 'one bad save plus another save still leaves the good board here');
});

test('when the board and its first backup are both unreadable, the second backup restores', async () => {
  fs.writeFileSync(DATA_FILE, '{"businesses": ');
  fs.writeFileSync(BACKUP_FILE, 'not json');

  const db = await loadDb();

  assert.equal(db.businesses[0].business.name, 'Gen One');
  assert.equal(readSaved(DATA_FILE).businesses[0].business.name, 'Gen One');
  assert.equal(fs.existsSync(BACKUP2_FILE), true, 'the generation it came from is left in place');
});

test('a name with accents and a curly apostrophe survives a save and reload', async () => {
  const db = await loadDb();
  const name = 'Café Niña’s Carinderia';
  db.businesses[0].business.name = name;
  await saveDb(db);

  assert.ok(fs.readFileSync(DATA_FILE).includes(Buffer.from(name, 'utf8')), 'the bytes on disk are UTF-8');
  assert.ok(!fs.readFileSync(DATA_FILE, 'utf8').includes('\uFFFD'), 'nothing was replaced with U+FFFD');
  assert.equal((await loadDb()).businesses[0].business.name, name, 'and it reads back unchanged');
});

test.after(() => {
  fs.rmSync(DATA_FILE, { force: true });
  fs.rmSync(BACKUP_FILE, { force: true });
  fs.rmSync(BACKUP2_FILE, { force: true });
  fs.rmSync(`${DATA_FILE}.corrupt`, { force: true });
});
