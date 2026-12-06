import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { OwnerCredentials } from '../src/lib/types.ts';
import { hashPassword, verifyPassword } from './auth.ts';

// A board with a password the owner no longer knows, plus data that must survive the reset.
const DATA_FILE = path.resolve('data/db.owner-reset-test.json');
fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
fs.writeFileSync(
  DATA_FILE,
  JSON.stringify({
    businesses: [
      {
        business: {
          id: 'reset-business',
          name: 'Reset Carinderia',
          type: 'food',
          headcount: 7,
          region: 'R6',
          minWageCentavos: null,
          cutoffDays: 15,
          restDay: 0,
          honorExemptPremiums: false,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
        secret: 'test-secret',
        staff: [],
        holidays: [],
        shifts: [],
        offers: [],
      },
    ],
    activeBusinessId: 'reset-business',
    rulesVersion: 'test',
    owner: hashPassword('forgotten-password'),
    sessionSecret: 'old-session-key',
  })
);
process.env.SALO_DATA_FILE = DATA_FILE;
delete process.env.SALO_OWNER_PASSWORD;

const { resetOwnerPassword } = await import('./owner-reset.ts');

test.after(() => {
  for (const suffix of ['', '.bak', '.bak2']) fs.rmSync(`${DATA_FILE}${suffix}`, { force: true });
});

/** The board as it lands on disk, typed enough to assert on. */
interface SavedBoard {
  owner?: OwnerCredentials;
  sessionSecret: string;
  businesses: Array<{ business: { name: string }; secret: string }>;
}

const readBoard = (): SavedBoard => JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) as SavedBoard;

test('a reset replaces the forgotten password and keeps the board', async () => {
  const name = await resetOwnerPassword('recovered-password');

  assert.equal(name, 'Reset Carinderia');
  const db = readBoard();
  assert.equal(verifyPassword(db.owner, 'recovered-password'), true);
  assert.equal(verifyPassword(db.owner, 'forgotten-password'), false);
  assert.equal(db.businesses[0].business.name, 'Reset Carinderia');
  assert.equal(db.businesses[0].secret, 'test-secret', 'link secrets are untouched');
});

test('a reset signs out every existing session', async () => {
  const before = readBoard().sessionSecret;
  await resetOwnerPassword('recovered-again');
  const after = readBoard().sessionSecret;

  assert.notEqual(before, after);
  assert.notEqual(after, 'old-session-key');
});
