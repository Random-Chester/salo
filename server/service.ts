import fs from 'node:fs';
import path from 'node:path';
import type {
  Business,
  BusinessStore,
  BusinessType,
  Db,
  GroupView,
  Offer,
  RankedCandidate,
  Reason,
  Shift,
  ShiftDetail,
  Staff,
  StaffView,
  State,
  WeekStats,
} from '../src/lib/types.ts';
import { computeWithPolicy, dateKey, holidayMap, type CostResult } from '../src/lib/rules.ts';
import { oldLogs } from '../src/lib/logs.ts';
import { addDays, normalizeMobile, parseDate } from '../src/lib/format.ts';
import { regionByCode } from '../src/lib/ph.ts';
import { t } from '../src/lib/i18n.ts';
import { makeToken, readToken, tokenBusinessId, type TokenPayload } from './tokens.ts';
import { newStore, uid } from './store.ts';

const EXPIRY_MINUTES = 45;

function nowIso(): string {
  return new Date().toISOString();
}

function publicBase(): string {
  if (process.env.SALO_PUBLIC_URL) return process.env.SALO_PUBLIC_URL.replace(/\/+$/, '');
  // A Vercel deployment names its own public origin; a staff link that pointed at localhost
  // would open nowhere on a phone, even when SALO_PUBLIC_URL was never set.
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  if (vercel) return `https://${vercel.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
  const parsed = Number(process.env.PORT);
  const port = String(Number.isFinite(parsed) && parsed > 0 ? parsed : 8787);
  const hasDist = fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'));
  return hasDist ? `http://localhost:${port}` : `http://localhost:${process.env.WEB_PORT || '5173'}`;
}

/** A shift or person that is not on the board; the API answers 404, not 400. */
export class NotFound extends Error {}

function requireShift(db: BusinessStore, id: string): Shift {
  const shift = db.shifts.find((s) => s.id === id);
  if (!shift) throw new NotFound('Shift not found.');
  return shift;
}

function requireStaff(db: BusinessStore, id: string): Staff {
  const staff = db.staff.find((s) => s.id === id);
  if (!staff) throw new NotFound('Person not found.');
  return staff;
}

/** Links list only active people, so an inactive id in a link or body was crafted. */
function requireActiveStaff(db: BusinessStore, id: string): Staff {
  const staff = requireStaff(db, id);
  if (!staff.active) throw new Error('That person is no longer on the team.');
  return staff;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export function rateBasisCentavos(db: BusinessStore): number {
  const rates = db.staff.filter((s) => s.active).map((s) => s.dailyRateCentavos);
  return median(rates) ?? 50000;
}

/**
 * Inputs reach the board through JSON, so a typo like "abc" would otherwise be stored as
 * NaN — which JSON writes as null and which then prices shifts at nothing. Every number and
 * list is checked here instead, and refused with a message the owner can read.
 */
const BUSINESS_TYPES: BusinessType[] = ['retail_service', 'food', 'other'];

function wholeNumber(value: unknown, min: number, max: number, message: string): number {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(message);
  return Math.min(max, Math.max(min, Math.round(n)));
}

/**
 * A U+FFFD in stored text means it was already mangled somewhere upstream (a cp1252
 * apostrophe, a bad copy-paste), so refuse it instead of saving the damage for good.
 */
export function readableText(raw: string, max: number): string {
  if (raw.includes('\uFFFD')) throw new Error('That text has broken characters. Retype it.');
  return raw.slice(0, max);
}

function weekdayOrNull(value: unknown, message: string): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 6) throw new Error(message);
  return n;
}

function textList(value: unknown, max: number): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error('That list is malformed.');
  return value
    .map((item) => readableText(String(item).trim(), 24))
    .filter(Boolean)
    .slice(0, max);
}

function weekdayList(value: unknown, message: string): number[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error(message);
  const days = value.map(Number);
  if (days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw new Error(message);
  return [...new Set(days)];
}

interface PricePair {
  payable: CostResult;
  ifHonored: CostResult;
}

function priceFor(
  db: BusinessStore,
  when: { date: string; start: string; end: string },
  dailyRateCentavos: number,
  restDay: number | null
): PricePair {
  const business = db.business;
  return computeWithPolicy({
    date: when.date,
    start: when.start,
    end: when.end,
    dailyRateCentavos,
    restDay,
    holidays: holidayMap(db.holidays),
    profile: {
      type: business.type,
      headcount: business.headcount,
      honorExemptPremiums: business.honorExemptPremiums,
    },
  });
}

function toDateTime(date: string, time: string): Date {
  const d = parseDate(date);
  const [h, m] = time.split(':').map(Number);
  d.setHours(h, m, 0, 0);
  return d;
}

function shiftEnd(shift: Shift): Date {
  const start = toDateTime(shift.date, shift.start);
  const end = toDateTime(shift.date, shift.end);
  if (end.getTime() <= start.getTime()) end.setDate(end.getDate() + 1);
  return end;
}

function mondayOf(date: string): string {
  const d = parseDate(date);
  const diff = d.getDay() === 0 ? -6 : 1 - d.getDay();
  d.setDate(d.getDate() + diff);
  return dateKey(d);
}

/** The Monday and Sunday around a date, both as date keys. */
function weekRange(date: string): { start: string; end: string } {
  const start = mondayOf(date);
  return { start, end: addDays(start, 6) };
}

function weekShiftsFor(db: BusinessStore, staffId: string, date: string): number {
  const { start, end } = weekRange(date);
  return db.shifts.filter(
    (s) =>
      s.filledBy === staffId &&
      (s.status === 'filled' || s.status === 'confirmed' || s.status === 'closed') &&
      s.date >= start &&
      s.date <= end
  ).length;
}

export function rankCandidates(db: BusinessStore, shift: Shift): RankedCandidate[] {
  const day = parseDate(shift.date).getDay();
  const shiftStart = toDateTime(shift.date, shift.start);
  const available = db.staff.filter((s) => s.active && !s.unavailableWeekdays.includes(day));

  const scored = available.map((staff) => {
    let score = 100;
    const reasons: Reason[] = [{ key: 'ask.reason.available' }];

    if (staff.restDay === day) {
      score -= 30;
      reasons.push({ key: 'ask.reason.restDay' });
    }

    const weekShifts = weekShiftsFor(db, staff.id, shift.date);
    score -= weekShifts * 6;
    if (weekShifts >= 4) reasons.push({ key: 'ask.reason.fairness', vars: { n: weekShifts } });

    if (staff.roles.includes(shift.role)) {
      score += 15;
      reasons.push({ key: 'ask.reason.role', vars: { role: shift.role } });
    }

    const lastEnd = db.shifts
      .filter((s) => s.filledBy === staff.id && s.date < shift.date)
      .map(shiftEnd)
      .sort((a, b) => b.getTime() - a.getTime())[0];
    if (lastEnd && (shiftStart.getTime() - lastEnd.getTime()) / 3_600_000 < 8) {
      score -= 25;
      reasons.push({ key: 'ask.reason.shortRest' });
    }

    const hiredDays = (Date.now() - new Date(staff.hiredAt).getTime()) / 86_400_000;
    if (hiredDays < 60) reasons.push({ key: 'ask.reason.newHire' });

    return { staff, score, reasons, weekShifts };
  });

  scored.sort((a, b) => b.score - a.score || a.weekShifts - b.weekShifts || a.staff.name.localeCompare(b.staff.name));

  return scored.slice(0, 5).map((row) => ({
    staffId: row.staff.id,
    name: row.staff.name,
    dailyRateCentavos: row.staff.dailyRateCentavos,
    reasons: row.reasons,
    score: row.score,
    weekShifts: row.weekShifts,
  }));
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Shape plus a round-trip, so 2026-02-31 is refused instead of rolling into March. */
export function isRealDate(value: string): boolean {
  const match = DATE_RE.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** 24-hour clock, 00:00 to 23:59. */
export function isRealTime(value: string): boolean {
  return TIME_RE.test(value);
}

export function createShift(
  db: BusinessStore,
  input: { date: string; start: string; end: string; role: string; slots?: number; note?: string }
): ShiftDetail {
  const business = db.business;
  if (!isRealDate(input.date)) throw new Error('A valid date is required.');
  if (!isRealTime(input.start) || !isRealTime(input.end)) throw new Error('A valid time is required.');

  const rate = rateBasisCentavos(db);
  const priced = priceFor(db, input, rate, business.restDay);
  const shift: Shift = {
    id: uid(),
    date: input.date,
    start: input.start,
    end: input.end,
    role: readableText((input.role ?? '').trim(), 40) || 'Staff',
    slots: Number.isFinite(input.slots) ? Math.max(1, Math.min(5, Math.round(input.slots!))) : 1,
    note: readableText(input.note ?? '', 160),
    status: 'draft',
    costCentavos: 0,
    costIfHonoredCentavos: 0,
    rateBasisCentavos: rate,
    breakdown: priced.payable,
    createdAt: nowIso(),
    filledBy: null,
    filledAt: null,
    confirmedAt: null,
    closedAt: null,
    shareToken: '',
  };
  shift.shareToken = makeToken(db.secret, db.business.id, shift.id, 'group');
  db.shifts.push(shift);
  priceForSlots(db, shift);
  return shiftDetail(db, shift.id);
}

function expireStale(db: BusinessStore): void {
  const cutoff = Date.now() - EXPIRY_MINUTES * 60_000;
  for (const shift of db.shifts) {
    if (shift.status === 'offered' && new Date(shift.createdAt).getTime() < cutoff) {
      shift.status = 'expired';
    }
  }
}

/** The answers that are covering the shift: the first `slots` yesses, in order. */
function coveringOffers(db: BusinessStore, shift: Shift): Offer[] {
  return db.offers
    .filter((o) => o.shiftId === shift.id && o.response === 'yes')
    // A late yes is recorded too; only the first `slots` answers are covering it.
    .sort((a, b) => (a.respondedAt ?? '').localeCompare(b.respondedAt ?? '') || a.rank - b.rank)
    .slice(0, shift.slots);
}

function filledNames(db: BusinessStore, shift: Shift): string[] {
  return coveringOffers(db, shift)
    .map((o) => db.staff.find((s) => s.id === o.staffId)?.name ?? o.staffName)
    .filter((name): name is string => Boolean(name));
}

function winnerName(db: BusinessStore, shift: Shift): string | null {
  const names = filledNames(db, shift);
  if (!names.length) return null;
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function yesCount(db: BusinessStore, shiftId: string): number {
  return db.offers.filter((o) => o.shiftId === shiftId && o.response === 'yes').length;
}

/** A job with an answer: someone has agreed to work it at this pay. */
const ANSWERED: Shift['status'][] = ['filled', 'confirmed'];

/**
 * Re-price and repair every shift on load, after a model or pricing change. A closed log
 * or an answer settles the pay; a job nobody has answered — or one whose answer no longer
 * holds — is priced with today's rules.
 */
export function refreshShifts(db: Db): void {
  for (const store of db.businesses) {
    // A board saved before deactivation withdrew answers may still credit an inactive person.
    const touched = new Set<string>();
    for (const staff of store.staff.filter((s) => !s.active)) {
      for (const id of withdrawAnswers(store, staff.id)) touched.add(id);
    }
    resyncShifts(store, touched);
    for (const shift of store.shifts) {
      // resyncShifts already re-priced a job whose answers changed; a closed log is settled.
      if (touched.has(shift.id) || shift.status === 'closed') continue;
      const answered = ANSWERED.includes(shift.status);
      if (!answered) priceForSlots(store, shift);
      syncStatus(store, shift);
      // syncStatus reopened it, so the answer that settled its pay is gone too.
      if (answered && !ANSWERED.includes(shift.status)) priceForSlots(store, shift);
    }
  }
}

/**
 * Price a shift for every person it needs: accepted people at their own rate, the slots
 * still open at the business's rate basis, so a two-person shift is never priced as one.
 */
function slotTotals(
  db: BusinessStore,
  shift: Shift
): { cost: number; honored: number; breakdown: Shift['breakdown'] | null } {
  const winners = coveringOffers(db, shift);
  let cost = 0;
  let honored = 0;
  let breakdown: Shift['breakdown'] | null = null;

  for (const offer of winners) {
    const staff = db.staff.find((s) => s.id === offer.staffId);
    if (!staff) continue;
    const priced = priceFor(db, shift, staff.dailyRateCentavos, staff.restDay);
    cost += priced.payable.totalCentavos;
    honored += priced.ifHonored.totalCentavos;
    breakdown = breakdown ?? priced.payable;
  }
  for (let slot = winners.length; slot < shift.slots; slot += 1) {
    const priced = priceFor(db, shift, shift.rateBasisCentavos, db.business.restDay);
    cost += priced.payable.totalCentavos;
    honored += priced.ifHonored.totalCentavos;
    breakdown = breakdown ?? priced.payable;
  }

  return { cost, honored, breakdown };
}

function priceForSlots(db: BusinessStore, shift: Shift): void {
  const { cost, honored, breakdown } = slotTotals(db, shift);
  shift.costCentavos = cost;
  shift.costIfHonoredCentavos = honored;
  shift.breakdown = breakdown ?? shift.breakdown;
}

function syncStatus(db: BusinessStore, shift: Shift): void {
  if (shift.status === 'closed') return;
  const yes = yesCount(db, shift.id);
  const confirmed = db.offers.filter((o) => o.shiftId === shift.id && o.response === 'yes' && o.confirmedAt).length;
  if (confirmed >= shift.slots) shift.status = 'confirmed';
  else if (yes >= shift.slots) shift.status = 'filled';
  else if (shift.status === 'confirmed' || shift.status === 'filled') {
    // Reopening restarts the 45-minute window; the old timestamp would expire it at once.
    shift.status = 'offered';
    shift.createdAt = nowIso();
  }
}

export function shiftDetail(db: BusinessStore, id: string): ShiftDetail {
  expireStale(db);
  const shift = requireShift(db, id);
  // Decided here once: the client never re-derives who is covering the shift.
  const covering = new Set(coveringOffers(db, shift).map((o) => o.id));
  const offers = db.offers
    .filter((o) => o.shiftId === shift.id)
    .sort((a, b) => a.rank - b.rank)
    .map((o) => {
      const staff = db.staff.find((s) => s.id === o.staffId);
      return {
        ...o,
        staffName: staff?.name ?? o.staffName ?? '—',
        covering: covering.has(o.id),
      };
    });
  // Today's price for every slot, not the one frozen at posting: the card and the Art. 94
  // note read from this, so a two-person shift must total both people.
  const perSlot = priceFor(db, shift, shift.rateBasisCentavos, db.business.restDay);
  const totals = slotTotals(db, shift);
  const priced = {
    payable: { ...perSlot.payable, totalCentavos: totals.cost },
    ifHonored: { ...perSlot.ifHonored, totalCentavos: totals.honored },
  };
  return {
    shift,
    offers,
    rank: rankCandidates(db, shift),
    groupLink: `${publicBase()}/#/g/${shift.shareToken}`,
    winnerName: winnerName(db, shift),
    costPreview: priced,
  };
}

export interface SendResult {
  shift: Shift;
  sent: number;
}

export function sendOffers(db: BusinessStore, shiftId: string, opts: { onlyPending?: boolean } = {}): SendResult {
  const shift = requireShift(db, shiftId);
  if (shift.status === 'closed') throw new Error('This shift is closed.');
  const ranked = rankCandidates(db, shift);
  if (!ranked.length) throw new Error('Nobody is available that day.');

  let sent = 0;
  for (const [index, candidate] of ranked.entries()) {
    const staff = requireStaff(db, candidate.staffId);
    let offer = db.offers.find((o) => o.shiftId === shift.id && o.staffId === staff.id);
    if (offer && opts.onlyPending && offer.response) continue;
    if (!offer) {
      offer = {
        id: uid(),
        shiftId: shift.id,
        staffId: staff.id,
        rank: index + 1,
        sentAt: null,
        respondedAt: null,
        response: null,
        confirmedAt: null,
        token: '',
      };
      offer.token = makeToken(db.secret, db.business.id, shift.id, staff.id);
      db.offers.push(offer);
    }
    offer.rank = index + 1;
    offer.sentAt = offer.sentAt ?? nowIso();
    sent += 1;
  }

  if (shift.status === 'draft' || shift.status === 'expired') shift.status = 'offered';
  // Every send is a fresh ask: the countdown the links show restarts, even mid-window.
  shift.createdAt = nowIso();
  syncStatus(db, shift);
  return { shift, sent };
}

export interface RespondResult {
  outcome: 'yes' | 'no' | 'late' | 'closed';
  winnerName: string | null;
}

export function respond(db: BusinessStore, shiftId: string, staffId: string, response: 'yes' | 'no'): RespondResult {
  expireStale(db);
  const shift = requireShift(db, shiftId);
  const staff = requireActiveStaff(db, staffId);
  // An expired link is closed too: the person tapping it is shown "closed", so the answer
  // must not quietly fill the shift behind that message. Resending reopens the window.
  if (shift.status === 'closed' || shift.status === 'expired') {
    return { outcome: 'closed', winnerName: winnerName(db, shift) };
  }

  let offer = db.offers.find((o) => o.shiftId === shiftId && o.staffId === staffId);
  if (!offer) {
    offer = {
      id: uid(),
      shiftId,
      staffId,
      rank: 0,
      sentAt: null,
      respondedAt: null,
      response: null,
      confirmedAt: null,
      token: '',
    };
    offer.token = makeToken(db.secret, db.business.id, shiftId, staffId);
    db.offers.push(offer);
  }

  // An answer is final. A second tap (a change of mind, a double submit) must not
  // overwrite it, or the shift can end up filled by someone whose offer still says "no".
  if (offer.response) {
    if (offer.response === 'no') return { outcome: 'no', winnerName: null };
    const covering = coveringOffers(db, shift).some((o) => o.id === offer.id);
    return covering
      ? { outcome: 'yes', winnerName: staff.name }
      : { outcome: 'late', winnerName: winnerName(db, shift) };
  }

  offer.response = response;
  offer.respondedAt = nowIso();
  offer.sentAt = offer.sentAt ?? nowIso();

  if (response === 'yes') {
    const othersYes = db.offers.filter((o) => o.shiftId === shiftId && o.staffId !== staffId && o.response === 'yes').length;
    if (othersYes >= shift.slots) {
      return { outcome: 'late', winnerName: winnerName(db, shift) };
    }
    if (!shift.filledBy) {
      shift.filledBy = staff.id;
      shift.filledAt = nowIso();
    }
    priceForSlots(db, shift);
    syncStatus(db, shift);
    return { outcome: 'yes', winnerName: staff.name };
  }

  return { outcome: 'no', winnerName: null };
}

export function confirmOffer(db: BusinessStore, shiftId: string, offerId: string): ShiftDetail {
  const shift = requireShift(db, shiftId);
  const offer = db.offers.find((o) => o.id === offerId && o.shiftId === shiftId);
  if (!offer) throw new NotFound('That answer was not found.');
  if (offer.response !== 'yes') throw new Error('Someone has to accept before you can confirm.');
  // A late yes is recorded but is not covering the shift; confirming it would mark the
  // board confirmed while the person on the board is somebody else.
  if (!coveringOffers(db, shift).some((o) => o.id === offer.id)) {
    throw new Error('That answer came after the shift was already covered.');
  }
  const staff = requireStaff(db, offer.staffId);

  offer.confirmedAt = nowIso();
  shift.filledBy = shift.filledBy ?? staff.id;
  shift.filledAt = shift.filledAt ?? nowIso();
  priceForSlots(db, shift);
  syncStatus(db, shift);
  shift.confirmedAt = nowIso();

  return shiftDetail(db, shift.id);
}

export function deleteShift(db: BusinessStore, shiftId: string): void {
  requireShift(db, shiftId);
  db.shifts = db.shifts.filter((s) => s.id !== shiftId);
  db.offers = db.offers.filter((o) => o.shiftId !== shiftId);
}

export function closeShift(db: BusinessStore, shiftId: string): ShiftDetail {
  const shift = requireShift(db, shiftId);
  shift.status = 'closed';
  shift.closedAt = nowIso();
  return shiftDetail(db, shiftId);
}

/**
 * The shop a link belongs to, whichever business is currently selected. The token's own
 * business id only picks the candidate; the MAC check below is what makes it trustworthy.
 */
function storeForToken(db: Db, token: string): { store: BusinessStore; payload: TokenPayload } {
  const claimed = tokenBusinessId(token);
  const candidates = claimed ? db.businesses.filter((b) => b.business.id === claimed) : db.businesses;
  for (const store of candidates) {
    const payload = readToken(store.secret, token);
    if (payload && payload.businessId === store.business.id) return { store, payload };
  }
  throw new Error('This link is invalid or has expired.');
}

export function staffViewByToken(db: Db, token: string): StaffView {
  const { store, payload } = storeForToken(db, token);
  if (payload.subject === 'group') throw new Error('This link is invalid or has expired.');
  expireStale(store);
  const shift = requireShift(store, payload.shiftId);
  const staff = requireActiveStaff(store, payload.subject);
  const offer = store.offers.find((o) => o.shiftId === shift.id && o.staffId === staff.id) ?? null;
  const business = store.business;
  const priced = priceFor(store, shift, staff.dailyRateCentavos, staff.restDay);
  const winner = winnerName(store, shift);
  // A yes only counts while it is one of the answers covering the shift.
  const covering = Boolean(offer) && coveringOffers(store, shift).some((o) => o.id === offer!.id);

  let outcome: StaffView['outcome'] = 'open';
  if (offer?.response === 'yes') {
    outcome = covering ? 'answered-yes' : 'late';
  } else if (offer?.response === 'no') {
    outcome = 'answered-no';
  } else if (shift.status === 'expired' || shift.status === 'closed') {
    // An expired shift had no winner; "someone was faster" would be a lie.
    outcome = 'closed';
  } else if (shift.status === 'filled' || shift.status === 'confirmed') {
    outcome = 'late';
  }

  return {
    shift,
    staff: { id: staff.id, name: staff.name },
    offer: offer ? { id: offer.id, response: offer.response, respondedAt: offer.respondedAt } : null,
    outcome,
    winnerName: winner,
    takeHomeCentavos: priced.payable.totalCentavos,
    businessName: business.name,
    consent: t('s5.consent'),
  };
}

export function groupViewByToken(db: Db, token: string): GroupView {
  const { store, payload } = storeForToken(db, token);
  if (payload.subject !== 'group') throw new Error('This link is invalid or has expired.');
  expireStale(store);
  const shift = requireShift(store, payload.shiftId);
  const staff = store.staff
    .filter((s) => s.active)
    .map((s) => ({
      id: s.id,
      name: s.name,
      responded: store.offers.find((o) => o.shiftId === shift.id && o.staffId === s.id)?.response ?? null,
    }));
  // A two-person shift is still open after the first yes; count answers, never filledBy.
  const confirmed = store.offers.filter((o) => o.shiftId === shift.id && o.response === 'yes' && o.confirmedAt).length;
  const yes = yesCount(store, shift.id);
  const full = confirmed >= shift.slots || yes >= shift.slots;
  const closed = shift.status === 'closed' || shift.status === 'expired';
  return {
    shift,
    staff,
    businessName: store.business.name,
    outcome: closed ? 'closed' : full ? 'filled' : 'open',
    winnerName: winnerName(store, shift),
    needed: Math.max(0, shift.slots - yes),
    // "Your take-home" is one person's pay, not the whole shift's bill.
    takeHomeCentavos: priceFor(store, shift, shift.rateBasisCentavos, store.business.restDay).payable.totalCentavos,
  };
}

export function respondByToken(db: Db, token: string, response: 'yes' | 'no'): RespondResult {
  const { store, payload } = storeForToken(db, token);
  if (payload.subject === 'group') throw new Error('This link is invalid or has expired.');
  return respond(store, payload.shiftId, payload.subject, response);
}

export function respondGroupByToken(db: Db, token: string, staffId: string, response: 'yes' | 'no'): RespondResult {
  const { store, payload } = storeForToken(db, token);
  if (payload.subject !== 'group') throw new Error('This link is invalid or has expired.');
  return respond(store, payload.shiftId, staffId, response);
}

export function weekStats(db: BusinessStore, date: string): WeekStats {
  const { start, end } = weekRange(date);
  const inWeek = db.shifts.filter((s) => s.date >= start && s.date <= end);
  const covered = inWeek.filter((s) => s.status === 'confirmed' || s.status === 'filled' || s.status === 'closed');
  const unfilled = inWeek.filter((s) => s.status === 'expired').length;

  const fills = covered
    .filter((s) => s.filledAt)
    .map((s) => (new Date(s.filledAt!).getTime() - new Date(s.createdAt).getTime()) / 60_000)
    .filter((m) => m >= 0);

  const perStaffRole = new Map<string, { staffId: string; role: string; count: number }>();
  for (const s of covered) {
    // Everyone covering the shift is credited, so a two-person job is not one person's credit.
    for (const offer of coveringOffers(db, s)) {
      const key = `${offer.staffId}|${s.role}`;
      const row = perStaffRole.get(key) ?? { staffId: offer.staffId, role: s.role, count: 0 };
      row.count += 1;
      perStaffRole.set(key, row);
    }
  }
  const top = [...perStaffRole.values()].sort((a, b) => b.count - a.count)[0];
  const topName = top ? db.staff.find((s) => s.id === top.staffId)?.name ?? null : null;

  return {
    covered: covered.length,
    unfilled,
    medianFillMinutes: median(fills),
    totalCostCentavos: covered.reduce((sum, s) => sum + s.costCentavos, 0),
    fairness: top && topName && top.count >= 2 ? { name: topName, role: top.role, count: top.count, total: covered.length } : null,
  };
}

const EMPTY_STATS: WeekStats = {
  covered: 0,
  unfilled: 0,
  medianFillMinutes: null,
  totalCostCentavos: 0,
  fairness: null,
};

/** The business a request acts on: the selected one, else the first on file. */
export function activeStore(db: Db): BusinessStore {
  const store = db.businesses.find((b) => b.business.id === db.activeBusinessId) ?? db.businesses[0];
  if (!store) throw new Error('Finish setup first.');
  return store;
}

export function state(db: Db): State {
  const businesses = db.businesses.map((b) => ({ id: b.business.id, name: b.business.name }));
  const store = db.businesses.find((b) => b.business.id === db.activeBusinessId) ?? db.businesses[0];
  if (!store) {
    return {
      businesses,
      business: null,
      staff: [],
      shifts: [],
      holidays: [],
      stats: EMPTY_STATS,
      rulesVersion: db.rulesVersion,
    };
  }
  expireStale(store);
  const todayKey = dateKey(new Date());
  const shifts = [...store.shifts]
    .sort((a, b) => (a.date === b.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date)))
    // Display only: a row keeps reading after its worker is removed, like the CSV does.
    .map((shift) => ({ ...shift, filledNames: filledNames(store, shift) }));
  return {
    businesses,
    business: store.business,
    staff: store.staff,
    shifts,
    holidays: store.holidays,
    stats: weekStats(store, todayKey),
    rulesVersion: db.rulesVersion,
  };
}

/** A new business starts empty: its own profile, staff, holidays, shifts and secret. */
export function createBusiness(db: Db, patch: Partial<Business>): Business {
  const name = (patch.name ?? '').trim();
  if (!name) throw new Error('A business name is required.');
  const business: Business = {
    id: uid(),
    name: readableText(name, 80),
    type: 'retail_service',
    headcount: 1,
    region: 'NCR',
    minWageCentavos: null,
    cutoffDays: 15,
    restDay: null,
    honorExemptPremiums: false,
    createdAt: nowIso(),
  };
  const store = newStore(business);
  // Validated before the shop is added, so a bad field cannot leave a half-made business behind.
  updateBusiness(store, patch);
  db.businesses.push(store);
  db.activeBusinessId = business.id;
  return business;
}

export function switchBusiness(db: Db, id: string): void {
  if (!db.businesses.some((b) => b.business.id === id)) throw new NotFound('Business not found.');
  db.activeBusinessId = id;
}

export function deleteBusiness(db: Db, id: string): void {
  if (!db.businesses.some((b) => b.business.id === id)) throw new NotFound('Business not found.');
  db.businesses = db.businesses.filter((b) => b.business.id !== id);
  if (db.activeBusinessId === id) db.activeBusinessId = db.businesses[0]?.business.id ?? null;
}

export function updateBusiness(db: BusinessStore, patch: Partial<Business>): Business {
  const business = db.business;
  if (patch.name !== undefined && patch.name.trim()) business.name = readableText(patch.name.trim(), 80);
  if (patch.type !== undefined) {
    if (!BUSINESS_TYPES.includes(patch.type)) throw new Error('Choose retail, food or other.');
    business.type = patch.type;
  }
  if (patch.headcount !== undefined) {
    business.headcount = wholeNumber(patch.headcount, 1, 500, 'Headcount must be a number of people.');
  }
  if (patch.region !== undefined) {
    if (!regionByCode(patch.region)) throw new Error('Choose a region.');
    business.region = patch.region;
  }
  if (patch.minWageCentavos !== undefined) {
    if (patch.minWageCentavos === null) {
      business.minWageCentavos = null;
    } else if (typeof patch.minWageCentavos === 'number' && Number.isFinite(patch.minWageCentavos) && patch.minWageCentavos >= 0) {
      business.minWageCentavos = Math.round(patch.minWageCentavos);
    } else {
      throw new Error('Minimum wage must be an amount in centavos.');
    }
  }
  if (patch.cutoffDays !== undefined) {
    if (patch.cutoffDays !== 15 && patch.cutoffDays !== 30) throw new Error('The cutoff is 15 or 30 days.');
    business.cutoffDays = patch.cutoffDays;
  }
  if (patch.restDay !== undefined) business.restDay = weekdayOrNull(patch.restDay, 'Rest day must be a weekday.');
  if (patch.honorExemptPremiums !== undefined) {
    if (typeof patch.honorExemptPremiums !== 'boolean') throw new Error('Honor exempt premiums must be true or false.');
    business.honorExemptPremiums = patch.honorExemptPremiums;
  }
  return business;
}

export function addStaff(db: BusinessStore, input: Partial<Staff>): Staff {
  const name = (input.name ?? '').trim();
  if (!name) throw new Error('A name is required.');
  const mobile = normalizeMobile(input.mobile ?? '');
  if (!mobile) throw new Error('Needs a valid PH mobile: 09xx xxx xxxx');
  const staff: Staff = {
    id: uid(),
    name: readableText(name, 60),
    mobile,
    dailyRateCentavos: wholeNumber(input.dailyRateCentavos ?? 0, 0, 100_000_00, 'Daily pay must be an amount in centavos.'),
    restDay: weekdayOrNull(input.restDay, 'Rest day must be a weekday.'),
    roles: textList(input.roles, 6),
    unavailableWeekdays: weekdayList(input.unavailableWeekdays, 'Unavailable days must be weekdays.'),
    active: typeof input.active === 'boolean' ? input.active : true,
    hiredAt: nowIso(),
  };
  db.staff.push(staff);
  return staff;
}

export function updateStaff(db: BusinessStore, id: string, patch: Partial<Staff>): Staff {
  const staff = requireStaff(db, id);
  if (patch.name !== undefined) {
    if (!patch.name.trim()) throw new Error('A name is required.');
    staff.name = readableText(patch.name.trim(), 60);
  }
  if (patch.mobile !== undefined) {
    const mobile = normalizeMobile(patch.mobile);
    if (!mobile) throw new Error('Needs a valid PH mobile: 09xx xxx xxxx');
    staff.mobile = mobile;
  }
  if (patch.dailyRateCentavos !== undefined) {
    staff.dailyRateCentavos = wholeNumber(patch.dailyRateCentavos, 0, 100_000_00, 'Daily pay must be an amount in centavos.');
  }
  if (patch.restDay !== undefined) staff.restDay = weekdayOrNull(patch.restDay, 'Rest day must be a weekday.');
  if (patch.roles !== undefined) staff.roles = textList(patch.roles, 6);
  if (patch.unavailableWeekdays !== undefined) {
    staff.unavailableWeekdays = weekdayList(patch.unavailableWeekdays, 'Unavailable days must be weekdays.');
  }
  if (patch.active !== undefined) {
    if (typeof patch.active !== 'boolean') throw new Error('Active must be true or false.');
    if (staff.active && !patch.active) resyncShifts(db, withdrawAnswers(db, staff.id));
    staff.active = patch.active;
  }
  return staff;
}

/**
 * A person who is no longer on the team cannot keep covering a job, so their answers are
 * withdrawn from the jobs still running. A closed log keeps its record; re-activating
 * starts from a clean slate rather than reviving an old yes.
 */
function withdrawAnswers(db: BusinessStore, staffId: string): Set<string> {
  const touched = new Set<string>();
  db.offers = db.offers.filter((offer) => {
    const shift = db.shifts.find((s) => s.id === offer.shiftId);
    if (offer.staffId !== staffId || shift?.status === 'closed') return true;
    touched.add(offer.shiftId);
    return false;
  });
  return touched;
}

/** Re-price and re-sync the jobs whose answers changed; a closed log keeps its cost. */
function resyncShifts(db: BusinessStore, touched: Set<string>): void {
  for (const shift of db.shifts) {
    if (!touched.has(shift.id)) continue;
    shift.filledBy = coveringOffers(db, shift)[0]?.staffId ?? null;
    if (shift.status === 'closed') continue;
    if (!shift.filledBy) shift.filledAt = null;
    // A confirmation cannot outlive the answer it came from.
    if (!db.offers.some((o) => o.shiftId === shift.id && o.confirmedAt)) shift.confirmedAt = null;
    priceForSlots(db, shift);
    syncStatus(db, shift);
  }
}

/**
 * Removing a person withdraws their answers, so the jobs they were on need someone again
 * and are priced for the open slot. Closed logs keep their cost as recorded.
 */
export function deleteStaff(db: BusinessStore, id: string): void {
  const name = db.staff.find((s) => s.id === id)?.name;
  const closed = new Set(db.shifts.filter((s) => s.status === 'closed').map((s) => s.id));
  const touched = new Set<string>();
  db.offers = db.offers.filter((offer) => {
    if (offer.staffId !== id) return true;
    if (!closed.has(offer.shiftId)) {
      touched.add(offer.shiftId);
      return false;
    }
    // A finished log keeps its record, stamped with the name while it was known.
    offer.staffName = offer.staffName ?? name;
    return true;
  });
  db.staff = db.staff.filter((s) => s.id !== id);
  resyncShifts(db, touched);
}

/** Spreadsheets execute cells starting with = + - @ or a control char, so force them to text. */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function csv(db: BusinessStore): string {
  const rows = [['date', 'start', 'end', 'role', 'status', 'filled_by', 'cost_pesos', 'hours', 'note']];
  const nameOf = new Map(db.staff.map((p) => [p.id, p.name]));
  // A closed log can outlive the person, so their last known name stands in.
  for (const offer of db.offers) if (offer.staffName && !nameOf.has(offer.staffId)) nameOf.set(offer.staffId, offer.staffName);
  const taken = new Map<string, { shifts: number; hours: number }>();

  for (const s of [...db.shifts].sort((a, b) => b.date.localeCompare(a.date))) {
    const hours = s.breakdown?.hours ?? 0;
    rows.push([
      s.date,
      s.start,
      s.end,
      s.role,
      s.status,
      // Everyone covering it, as on the board rows, not just the first yes.
      filledNames(db, s).join(', ') || nameOf.get(s.filledBy ?? '') || '',
      (s.costCentavos / 100).toFixed(2),
      String(hours),
      s.note,
    ]);
    // Every person covering the shift is credited, including the second of a pair.
    for (const offer of coveringOffers(db, s)) {
      const row = taken.get(offer.staffId) ?? { shifts: 0, hours: 0 };
      row.shifts += 1;
      row.hours += hours;
      taken.set(offer.staffId, row);
    }
  }

  if (taken.size) {
    rows.push([]);
    rows.push(['staff', 'shifts_taken', 'hours_taken']);
    for (const [id, row] of taken) {
      rows.push([nameOf.get(id) ?? '—', String(row.shifts), row.hours.toFixed(1)]);
    }
  }

  return rows.map((row) => row.map(csvCell).join(',')).join('\n');
}

/**
 * Delete shifts dated more than `days` ago, along with their answers: finished ones, and
 * drafts nobody ever sent. Only a shift with links out is still live, so only it is kept.
 */
export function deleteOldLogs(db: BusinessStore, days: number): number {
  if (days !== 30 && days !== 60) throw new Error('Choose 30 or 60 days.');

  const doomed = new Set(oldLogs(db.shifts, days).map((s) => s.id));
  db.shifts = db.shifts.filter((s) => !doomed.has(s.id));
  db.offers = db.offers.filter((o) => !doomed.has(o.shiftId));
  return doomed.size;
}
