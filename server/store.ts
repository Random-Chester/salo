import crypto from 'node:crypto';
import path from 'node:path';
import type { Business, BusinessStore, Db, Holiday, Offer, Shift, Staff } from '../src/lib/types.ts';
import { DEFAULT_HOLIDAYS } from '../src/lib/ph.ts';
import { computeWithPolicy, dateKey, holidayMap, RULES_VERSION } from '../src/lib/rules.ts';
import { makeToken, readToken } from './tokens.ts';
import { fileStorage, kvStorage, type BoardStorage } from './board-storage.ts';
import { VERSION } from '../src/lib/version.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
/** Tests point this at a throwaway file so they never touch the owner's board. */
const FILE = process.env.SALO_DATA_FILE ? path.resolve(process.env.SALO_DATA_FILE) : path.join(DATA_DIR, 'db.json');

/** A deployment with nowhere durable to keep the board: refusing beats losing it. */
export class MissingBoardStorage extends Error {
  constructor() {
    super(
      `This deployment has no durable board storage: connect an Upstash Redis database to the project, set KV_REST_API_URL and KV_REST_API_TOKEN, then redeploy. Salo stopped here instead of keeping the board in a file that the next cold start would replace with demo data. (build ${VERSION})`
    );
    this.name = 'MissingBoardStorage';
  }
}

/**
 * A JSON file on the owner's machine; one KV key when the deployment injects an
 * Upstash-compatible REST endpoint, because a Vercel function has no durable disk.
 *
 * Resolved per use rather than at import, so a misconfigured deployment answers its
 * first request with a message instead of failing to load the module at all.
 */
export function resolveStorage(env: NodeJS.ProcessEnv = process.env): BoardStorage {
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  if (url && token) return kvStorage(url, token);
  // Vercel sets both in a function, whose only disk is the read-only deploy bundle;
  // `vercel dev` says development and still has the owner's real disk.
  if (env.VERCEL && env.VERCEL_ENV !== 'development') throw new MissingBoardStorage();
  return fileStorage(FILE);
}

/** The board this process reads and writes, so a tool can check the same file without guessing. */
export function dataFile(): string {
  return FILE;
}

/** Whether any saved board exists, so the reset tool can refuse to seed a demo one. */
export function boardExists(): Promise<boolean> {
  return resolveStorage().exists();
}

export function uid(): string {
  return crypto.randomUUID();
}

function isoAt(date: string, hours: number, minutes: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d, hours, minutes, 0, 0).toISOString();
}

function shiftDate(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return dateKey(d);
}

/** A brand-new business: its own profile, people, holidays, shifts and link secret. */
export function newStore(business: Business): BusinessStore {
  return {
    business,
    secret: crypto.randomBytes(24).toString('hex'),
    staff: [],
    shifts: [],
    offers: [],
    holidays: [...DEFAULT_HOLIDAYS],
  };
}

export function emptyDb(): Db {
  return { businesses: [], activeBusinessId: null, rulesVersion: RULES_VERSION };
}

function demoDb(): Db {
  const business: Business = {
    id: uid(),
    name: 'Nena’s Carinderia',
    type: 'food',
    headcount: 7,
    region: 'R6',
    minWageCentavos: null,
    cutoffDays: 15,
    restDay: 0,
    honorExemptPremiums: false,
    createdAt: new Date().toISOString(),
  };
  const store = newStore(business);

  const people: Array<Omit<Staff, 'id' | 'active' | 'hiredAt'> & { monthsAgo: number }> = [
    { name: 'Ana Reyes', mobile: '09171234567', dailyRateCentavos: 52000, restDay: 1, roles: ['Barista', 'Closing'], unavailableWeekdays: [3], monthsAgo: 22 },
    { name: 'Jayson Cruz', mobile: '09181234567', dailyRateCentavos: 50000, restDay: 4, roles: ['Closing', 'Cashier'], unavailableWeekdays: [], monthsAgo: 14 },
    { name: 'Liza Mendoza', mobile: '09191234567', dailyRateCentavos: 48000, restDay: 0, roles: ['Cashier'], unavailableWeekdays: [], monthsAgo: 1 },
    { name: 'Marlon Santos', mobile: '09201234567', dailyRateCentavos: 52000, restDay: 2, roles: ['Barista'], unavailableWeekdays: [5], monthsAgo: 9 },
    { name: 'Grace Lim', mobile: '09211234567', dailyRateCentavos: 50000, restDay: 3, roles: ['Cashier', 'Barista'], unavailableWeekdays: [], monthsAgo: 18 },
    { name: 'Ruel Bautista', mobile: '09221234567', dailyRateCentavos: 48000, restDay: 5, roles: ['Closing'], unavailableWeekdays: [], monthsAgo: 6 },
    { name: 'Jomar Diaz', mobile: '09231234567', dailyRateCentavos: 50000, restDay: 3, roles: ['Barista', 'Cashier'], unavailableWeekdays: [], monthsAgo: 3 },
  ];

  store.staff = people.map((p) => {
    const hired = new Date();
    hired.setMonth(hired.getMonth() - p.monthsAgo);
    return {
      id: uid(),
      name: p.name,
      mobile: p.mobile,
      dailyRateCentavos: p.dailyRateCentavos,
      restDay: p.restDay,
      roles: p.roles,
      unavailableWeekdays: p.unavailableWeekdays,
      active: true,
      hiredAt: hired.toISOString(),
    };
  });

  const seedShift = (
    offset: number,
    start: string,
    end: string,
    role: string,
    winner: string,
    decline: string,
    fillMinutes: number
  ) => {
    const date = shiftDate(offset);
    const staff = store.staff.find((s) => s.name === winner)!;
    const other = store.staff.find((s) => s.name === decline)!;
    const input = {
      date,
      start,
      end,
      dailyRateCentavos: staff.dailyRateCentavos,
      restDay: staff.restDay,
      holidays: holidayMap(store.holidays),
      profile: { type: business.type, headcount: business.headcount, honorExemptPremiums: business.honorExemptPremiums },
    };
    const priced = computeWithPolicy(input);
    const shift: Shift = {
      id: uid(),
      date,
      start,
      end,
      role,
      slots: 1,
      note: '',
      status: 'confirmed',
      costCentavos: priced.payable.totalCentavos,
      costIfHonoredCentavos: priced.ifHonored.totalCentavos,
      rateBasisCentavos: staff.dailyRateCentavos,
      breakdown: priced.payable,
      createdAt: isoAt(date, 5, 52),
      filledBy: staff.id,
      filledAt: new Date(new Date(isoAt(date, 5, 52)).getTime() + fillMinutes * 60_000).toISOString(),
      confirmedAt: new Date(new Date(isoAt(date, 5, 52)).getTime() + (fillMinutes + 2) * 60_000).toISOString(),
      closedAt: null,
      shareToken: '',
    };
    shift.shareToken = makeToken(store.secret, business.id, shift.id, 'group');
    store.shifts.push(shift);
    const mkOffer = (s: Staff, rank: number, response: 'yes' | 'no'): Offer => {
      const offer: Offer = {
        id: uid(),
        shiftId: shift.id,
        staffId: s.id,
        rank,
        sentAt: shift.createdAt,
        respondedAt: new Date(new Date(shift.createdAt).getTime() + (response === 'yes' ? fillMinutes : 4) * 60_000).toISOString(),
        response,
        confirmedAt: response === 'yes' ? shift.confirmedAt : null,
        token: '',
      };
      offer.token = makeToken(store.secret, business.id, shift.id, s.id);
      return offer;
    };
    const yesOffer = mkOffer(staff, 1, 'yes');
    const noOffer = mkOffer(other, 2, 'no');
    store.offers.push(yesOffer, noOffer);
  };

  seedShift(-7, '07:00', '15:00', 'Barista', 'Ana Reyes', 'Jayson Cruz', 6);
  seedShift(-5, '14:00', '22:00', 'Cashier', 'Jayson Cruz', 'Liza Mendoza', 11);
  seedShift(-4, '14:00', '22:00', 'Closing', 'Jayson Cruz', 'Grace Lim', 9);
  seedShift(-3, '06:00', '14:00', 'Barista', 'Ana Reyes', 'Marlon Santos', 14);

  return { businesses: [store], activeBusinessId: business.id, rulesVersion: RULES_VERSION };
}

/** Files written before multi-business kept one shop at the top level; adopt it as-is. */
type LegacyDb = Partial<Db> & {
  business?: Business | null;
  secret?: string;
  staff?: Staff[];
  shifts?: Shift[];
  offers?: Offer[];
  holidays?: Holiday[];
};

/** Rebuilds one field at a time, so retired fields (SMS budget, ledger, message log) cannot linger. */
function normalizeStore(raw: BusinessStore): BusinessStore {
  const b = raw.business;
  return {
    business: {
      id: b.id,
      name: b.name,
      type: b.type,
      headcount: b.headcount,
      region: b.region,
      minWageCentavos: b.minWageCentavos ?? null,
      cutoffDays: b.cutoffDays ?? 15,
      restDay: b.restDay ?? null,
      honorExemptPremiums: b.honorExemptPremiums ?? false,
      createdAt: b.createdAt,
    },
    secret: raw.secret,
    staff: raw.staff ?? [],
    holidays: raw.holidays ?? [...DEFAULT_HOLIDAYS],
    shifts: raw.shifts ?? [],
    offers: (raw.offers ?? []).map((o) => ({
      id: o.id,
      shiftId: o.shiftId,
      staffId: o.staffId,
      rank: o.rank,
      sentAt: o.sentAt,
      respondedAt: o.respondedAt,
      response: o.response,
      confirmedAt: o.confirmedAt,
      token: o.token,
      staffName: o.staffName,
    })),
  };
}

/** Links stored before tokens carried a business id are re-minted once, then left alone. */
function upgradeTokens(store: BusinessStore): BusinessStore {
  const { secret } = store;
  const { id: businessId } = store.business;
  for (const shift of store.shifts) {
    if (readToken(secret, shift.shareToken)?.subject !== 'group') {
      shift.shareToken = makeToken(secret, businessId, shift.id, 'group');
    }
  }
  for (const offer of store.offers) {
    if (readToken(secret, offer.token)?.subject !== offer.staffId) {
      offer.token = makeToken(secret, businessId, offer.shiftId, offer.staffId);
    }
  }
  return store;
}

function migrate(raw: LegacyDb): Db {
  if (Array.isArray(raw.businesses)) {
    return {
      businesses: raw.businesses.map((store) => upgradeTokens(normalizeStore(store))),
      activeBusinessId: raw.activeBusinessId ?? null,
      rulesVersion: raw.rulesVersion ?? RULES_VERSION,
      owner: raw.owner,
      sessionSecret: raw.sessionSecret,
    };
  }
  if (!raw.business) return emptyDb();
  return {
    businesses: [
      upgradeTokens(normalizeStore({
        business: raw.business,
        secret: raw.secret ?? crypto.randomBytes(24).toString('hex'),
        staff: raw.staff ?? [],
        shifts: raw.shifts ?? [],
        offers: raw.offers ?? [],
        holidays: raw.holidays ?? [...DEFAULT_HOLIDAYS],
      })),
    ],
    activeBusinessId: raw.business.id,
    rulesVersion: raw.rulesVersion ?? RULES_VERSION,
    owner: raw.owner,
    sessionSecret: raw.sessionSecret,
  };
}

/** Reads one stored board without throwing; null means missing, unreadable or not JSON. */
function parseBoard(text: string | null): { db: Db; raw: LegacyDb; text: string } | null {
  if (text === null) return null;
  try {
    const raw = JSON.parse(text) as LegacyDb;
    return { db: migrate(raw), raw, text };
  } catch {
    return null;
  }
}

export async function loadDb(): Promise<Db> {
  const storage = resolveStorage();
  const board = parseBoard(await storage.readMain());
  if (board) {
    // If normalising dropped retired fields, write the tidy board back once.
    if (JSON.stringify(board.db) !== JSON.stringify(board.raw)) await saveDb(board.db);
    return board.db;
  }

  // A restart or a cut-short save can leave the board missing or half-written.
  // The earlier boards are one read away, so use them instead of starting from demo data.
  for (const which of [1, 2] as const) {
    const rescued = parseBoard(await storage.readBackup(which));
    if (!rescued) continue;
    const name = which === 1 ? 'the previous board' : 'the board before that';
    console.error(`[salo] the saved board was unreadable; restored ${name}.`);
    await storage.setAside();
    // The good generation stays intact if this restore is itself cut short.
    await storage.restore(rescued.text);
    return rescued.db;
  }

  console.error('[salo] no readable board or backup; starting fresh.');
  const db = demoDb();
  await saveDb(db);
  return db;
}

/**
 * Saves through the storage layer: a flushed temp file and atomic renames locally, one KV
 * key otherwise. The old board steps back a generation, so a reader never sees half a write
 * and one bad save plus a second save still leaves the board from before the bad one.
 */
export async function saveDb(db: Db): Promise<void> {
  await resolveStorage().save(JSON.stringify(db, null, 2));
}

/** A fresh demo board, keeping the owner's password and session key so a reset does not sign them out. */
export async function resetDb(previous?: Db): Promise<Db> {
  const db = demoDb();
  db.owner = previous?.owner;
  db.sessionSecret = previous?.sessionSecret;
  await saveDb(db);
  return db;
}

export function addHolidayToDb(store: BusinessStore, holiday: Holiday): void {
  store.holidays = store.holidays.filter((h) => h.date !== holiday.date);
  store.holidays.push(holiday);
  store.holidays.sort((a, b) => a.date.localeCompare(b.date));
}

export function removeHolidayFromDb(store: BusinessStore, date: string): void {
  store.holidays = store.holidays.filter((h) => h.date !== date);
}
