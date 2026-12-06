import test from 'node:test';
import assert from 'node:assert/strict';
import type { Business, BusinessStore, Db } from '../src/lib/types.ts';
import { emptyDb, newStore } from './store.ts';
import { makeToken } from './tokens.ts';
import { oldLogs } from '../src/lib/logs.ts';
import {
  activeStore,
  addStaff,
  closeShift,
  deleteOldLogs,
  confirmOffer,
  createBusiness,
  createShift,
  csv,
  deleteBusiness,
  deleteShift,
  deleteStaff,
  groupViewByToken,
  rankCandidates,
  refreshShifts,
  respond,
  respondByToken,
  respondGroupByToken,
  openShift,
  shiftDetail,
  staffViewByToken,
  state,
  updateStaff,
  switchBusiness,
} from './service.ts';

function wrap(store: BusinessStore): Db {
  return { businesses: [store], activeBusinessId: store.business.id, rulesVersion: 'test' };
}

function testStore(): BusinessStore {
  const business: Business = {
    id: 'biz',
    name: 'Test Carinderia',
    type: 'food',
    headcount: 7,
    region: 'R6',
    minWageCentavos: null,
    cutoffDays: 15,
    restDay: 0,
    honorExemptPremiums: false,
    createdAt: new Date().toISOString(),
  };
  const db = newStore(business);
  db.staff = ['Ana', 'Jayson', 'Liza', 'Marlon', 'Grace'].map((name, i) => ({
    id: `s${i}`,
    name,
    mobile: `0917000000${i}`,
    dailyRateCentavos: 50_000,
    restDay: null,
    roles: [],
    unavailableWeekdays: [],
    active: true,
    hiredAt: new Date(Date.now() - 200 * 86_400_000).toISOString(),
  }));
  return db;
}

test('first accept wins and the second responder is told kindly', () => {
  const db = testStore();
  const detail = createShift(db, { date: '2026-11-20', start: '07:00', end: '15:00', role: 'Barista' });
  const shiftId = detail.shift.id;

  const first = respond(db, shiftId, 's0', 'yes');
  assert.equal(first.outcome, 'yes');
  assert.equal(first.winnerName, 'Ana');

  const second = respond(db, shiftId, 's1', 'yes');
  assert.equal(second.outcome, 'late');
  assert.equal(second.winnerName, 'Ana');

  const shift = db.shifts.find((s) => s.id === shiftId)!;
  assert.equal(shift.status, 'filled');
  assert.equal(shift.filledBy, 's0');
  assert.ok(shift.costCentavos > 0);
});

test('a shift needing two people stays open after the first yes', () => {
  const db = wrap(testStore());
  const detail = createShift(db.businesses[0], { date: '2026-11-21', start: '07:00', end: '15:00', role: 'Barista', slots: 2 });
  const store = db.businesses[0];
  const token = store.shifts[0].shareToken;

  const first = respond(store, detail.shift.id, 's0', 'yes');
  assert.equal(first.outcome, 'yes');
  assert.equal(groupViewByToken(db, token).outcome, 'open');
  assert.notEqual(store.shifts[0].status, 'filled');

  const second = respond(store, detail.shift.id, 's1', 'yes');
  assert.equal(second.outcome, 'yes');
  const full = groupViewByToken(db, token);
  assert.equal(full.outcome, 'filled');
  assert.equal(full.winnerName, 'Ana and Jayson');

  const third = respond(store, detail.shift.id, 's2', 'yes');
  assert.equal(third.outcome, 'late');
});

test('a shift is priced for every person it needs, not just the first yes', () => {
  const db = wrap(testStore());
  const store = db.businesses[0];
  // Two weekdays, so the comparison is not muddied by rest-day premiums.
  const single = createShift(store, { date: '2026-11-25', start: '07:00', end: '15:00', role: 'Barista' });
  const double = createShift(store, { date: '2026-11-26', start: '07:00', end: '15:00', role: 'Barista', slots: 2 });

  const one = store.shifts.find((s) => s.id === single.shift.id)!;
  const two = store.shifts.find((s) => s.id === double.shift.id)!;
  assert.equal(two.costCentavos, one.costCentavos * 2, 'both slots are priced from the start');

  respond(store, two.id, 's0', 'yes');
  assert.equal(two.costCentavos, one.costCentavos * 2, 'one acceptance does not halve the bill');

  // The second person is paid at their own rate, so the bill is the sum of both.
  store.staff[1].dailyRateCentavos = 60_000;
  respond(store, two.id, 's1', 'yes');
  assert.equal(two.costCentavos, one.costCentavos + 60_000);

  respond(store, two.id, 's2', 'yes'); // a late yes must not change the price
  assert.equal(two.costCentavos, one.costCentavos + 60_000);
});

test('the group link says how many people are still needed', () => {
  const db = wrap(testStore());
  const store = db.businesses[0];
  const detail = createShift(store, { date: '2026-11-24', start: '07:00', end: '15:00', role: 'Barista', slots: 2 });
  const token = store.shifts[0].shareToken;

  assert.equal(groupViewByToken(db, token).needed, 2);
  respond(store, detail.shift.id, 's0', 'yes');
  assert.equal(groupViewByToken(db, token).needed, 1);
  respond(store, detail.shift.id, 's1', 'yes');
  assert.equal(groupViewByToken(db, token).needed, 0);
});

test('a link keeps working after another business is made active', () => {
  const db = emptyDb();
  createBusiness(db, { name: 'Carinderia A', type: 'food', headcount: 7 });
  const storeA = activeStore(db);
  addStaff(storeA, { name: 'Ana', mobile: '09170000000', dailyRateCentavos: 50_000 });
  const detail = createShift(storeA, { date: '2026-11-20', start: '07:00', end: '15:00', role: 'Barista' });
  openShift(storeA, detail.shift.id);
  respond(storeA, detail.shift.id, storeA.staff[0].id, 'no');
  const offer = storeA.offers[0];

  createBusiness(db, { name: 'Carinderia B', type: 'food', headcount: 4 });
  assert.equal(activeStore(db).business.name, 'Carinderia B');

  const staffView = staffViewByToken(db, offer.token);
  assert.equal(staffView.businessName, 'Carinderia A');
  assert.equal(staffView.staff.name, 'Ana');
  assert.equal(staffView.shift.id, detail.shift.id);

  const groupView = groupViewByToken(db, detail.shift.shareToken);
  assert.equal(groupView.businessName, 'Carinderia A');
  assert.equal(groupView.staff.length, 1);
  assert.equal(groupView.staff[0].id, storeA.staff[0].id);
});

test('a staff token replayed as another business\'s link is refused', () => {
  const db = emptyDb();
  createBusiness(db, { name: 'Carinderia A', type: 'food', headcount: 7 });
  const storeA = activeStore(db);
  addStaff(storeA, { name: 'Ana', mobile: '09170000000', dailyRateCentavos: 50_000 });
  const detail = createShift(storeA, { date: '2026-11-20', start: '07:00', end: '15:00', role: 'Barista' });
  openShift(storeA, detail.shift.id);
  const token = makeToken(storeA.secret, storeA.business.id, detail.shift.id, storeA.staff[0].id);

  createBusiness(db, { name: 'Carinderia B', type: 'food', headcount: 4 });
  const storeB = activeStore(db);
  assert.notEqual(storeA.business.id, storeB.business.id);

  // Re-encode the payload to claim business B while keeping business A's signature.
  const [encoded, mac] = token.split('.');
  const [, shiftId, subject, exp] = Buffer.from(encoded, 'base64url').toString('utf8').split('|');
  const forged = `${Buffer.from(`${storeB.business.id}|${shiftId}|${subject}|${exp}`, 'utf8').toString('base64url')}.${mac}`;

  assert.throws(() => staffViewByToken(db, forged), /invalid or has expired/);
  assert.throws(() => respondByToken(db, forged, 'yes'), /invalid or has expired/);
  assert.equal(storeA.offers.length, 0, 'the real answer was not recorded');
  assert.equal(storeB.offers.length, 0, 'no offer appeared on the other business');
});

test('a tampered or expired staff token gets a clean error, not a shift', () => {
  const db = wrap(testStore());
  const store = db.businesses[0];
  const detail = createShift(store, { date: '2026-11-20', start: '07:00', end: '15:00', role: 'Barista' });
  openShift(store, detail.shift.id);
  const token = makeToken(store.secret, store.business.id, detail.shift.id, store.staff[0].id);
  const [encoded, mac] = token.split('.');
  const flipped = `${encoded}.${mac.slice(0, -1)}${mac.endsWith('A') ? 'B' : 'A'}`;

  for (const bad of [flipped, 'not-a-token', '']) {
    assert.throws(() => staffViewByToken(db, bad), /invalid or has expired/, 'view is refused');
    assert.throws(() => respondByToken(db, bad, 'yes'), /invalid or has expired/, 'answer is refused');
  }

  const expired = makeToken(store.secret, store.business.id, detail.shift.id, store.staff[0].id, -1);
  assert.throws(() => staffViewByToken(db, expired), /invalid or has expired/);
  assert.throws(() => respondByToken(db, expired, 'yes'), /invalid or has expired/);

  assert.ok(store.offers.every((o) => o.response === null), 'no answer was recorded from any bad link');
  assert.equal(store.shifts.find((s) => s.id === detail.shift.id)!.status, 'offered');
});

test('a group link cannot answer for someone no longer on the team', () => {
  const db = testStore();
  const detail = createShift(db, { date: '2026-11-20', start: '07:00', end: '15:00', role: 'Barista' });
  db.staff[1].active = false;

  assert.throws(
    () => respondGroupByToken(wrap(db), detail.shift.shareToken, 's1', 'yes'),
    /no longer on the team/
  );
  assert.equal(db.offers.length, 0, 'no offer is created for an inactive person');

  const answer = respondGroupByToken(wrap(db), detail.shift.shareToken, 's0', 'yes');
  assert.equal(answer.outcome, 'yes');
  assert.equal(db.shifts.find((s) => s.id === detail.shift.id)!.filledBy, 's0');
});

test('marking someone inactive withdraws their answers and reopens the job', () => {
  const db = testStore();
  db.staff[0].dailyRateCentavos = 80_000; // the person who leaves is the pricier one
  const detail = createShift(db, { date: '2026-11-20', start: '07:00', end: '15:00', role: 'Barista' });
  const shiftId = detail.shift.id;
  respond(db, shiftId, 's0', 'yes');
  confirmOffer(db, shiftId, db.offers.find((o) => o.shiftId === shiftId && o.staffId === 's0')!.id);
  assert.equal(db.shifts.find((s) => s.id === shiftId)!.status, 'confirmed');

  updateStaff(db, 's0', { active: false });

  const shift = db.shifts.find((s) => s.id === shiftId)!;
  assert.equal(shift.status, 'offered');
  assert.equal(shift.filledBy, null);
  assert.equal(shift.confirmedAt, null);
  // Priced for the open slot, not at the pay of the person who left.
  assert.equal(shift.costCentavos, shift.rateBasisCentavos);
  assert.ok(!db.offers.some((o) => o.staffId === 's0'), 'their offers go with them');
  assert.equal(db.staff.find((s) => s.id === 's0')!.active, false);
});

test('a reopened shift gets a fresh window instead of expiring at once', () => {
  const db = testStore();
  const input = { date: dayFromToday(3), start: '07:00', end: '15:00', role: 'Barista' };
  const viaInactive = createShift(db, input);
  const viaDelete = createShift(db, input);
  respond(db, viaInactive.shift.id, 's0', 'yes');
  respond(db, viaDelete.shift.id, 's1', 'yes');
  // Jobs that have been sitting on the board for a while, as they would be before either action.
  const threeHoursAgo = new Date(Date.now() - 3 * 3_600_000).toISOString();
  for (const detail of [viaInactive, viaDelete]) {
    db.shifts.find((s) => s.id === detail.shift.id)!.createdAt = threeHoursAgo;
  }

  updateStaff(db, 's0', { active: false });
  deleteStaff(db, 's1');

  for (const detail of [viaInactive, viaDelete]) {
    const shift = db.shifts.find((s) => s.id === detail.shift.id)!;
    assert.equal(shift.status, 'offered');
    assert.ok(Date.now() - new Date(shift.createdAt).getTime() < 60_000, 'the window restarted');
    // A read runs the 45-minute rule; without the fresh stamp this would already be expired.
    assert.equal(shiftDetail(db, shift.id).shift.status, 'offered', 'still live on the next read');
  }
});

test('a two-slot job losing an inactive person keeps the other yes and asks for one more', () => {
  const db = testStore();
  db.staff[0].dailyRateCentavos = 80_000; // the person who leaves is the pricier one
  const detail = createShift(db, { date: dayFromToday(3), start: '07:00', end: '15:00', role: 'Barista', slots: 2 });
  const shiftId = detail.shift.id;
  respond(db, shiftId, 's0', 'yes');
  respond(db, shiftId, 's1', 'yes');
  const filled = db.shifts.find((s) => s.id === shiftId)!;
  assert.equal(filled.status, 'filled');
  const costWithTwo = filled.costCentavos;

  updateStaff(db, 's0', { active: false });

  const shift = db.shifts.find((s) => s.id === shiftId)!;
  assert.equal(shift.status, 'offered', 'the slot nobody covers is open again');
  assert.equal(shift.filledBy, 's1', 'the person still covering it keeps the shift');
  assert.ok(shift.costCentavos < costWithTwo, 'the open slot is no longer paid for');
  assert.deepEqual(db.offers.map((o) => o.staffId), ['s1'], 'only their answer was withdrawn');
  assert.equal(groupViewByToken(wrap(db), detail.shift.shareToken).needed, 1, 'the link asks for one more');
});

test('losing one of two confirmed people reopens one slot, not the whole job', () => {
  const db = testStore();
  const detail = createShift(db, { date: dayFromToday(3), start: '07:00', end: '15:00', role: 'Barista', slots: 2 });
  const shiftId = detail.shift.id;
  for (const id of ['s0', 's1']) {
    respond(db, shiftId, id, 'yes');
    confirmOffer(db, shiftId, db.offers.find((o) => o.shiftId === shiftId && o.staffId === id)!.id);
  }
  assert.equal(db.shifts.find((s) => s.id === shiftId)!.status, 'confirmed');

  updateStaff(db, 's0', { active: false });

  const shift = db.shifts.find((s) => s.id === shiftId)!;
  assert.equal(shift.status, 'offered', 'one confirmed person is not a confirmed pair');
  assert.equal(shift.filledBy, 's1');
  assert.ok(db.offers.find((o) => o.staffId === 's1')!.confirmedAt, 'the remaining confirmation stands');
});

test('marking someone inactive leaves a closed log exactly as it was', () => {
  const db = testStore();
  const detail = createShift(db, { date: dayFromToday(-1), start: '07:00', end: '15:00', role: 'Barista' });
  const shiftId = detail.shift.id;
  respond(db, shiftId, 's0', 'yes');
  confirmOffer(db, shiftId, db.offers.find((o) => o.shiftId === shiftId && o.staffId === 's0')!.id);
  closeShift(db, shiftId);
  const before = { ...db.shifts.find((s) => s.id === shiftId)! };
  const answers = db.offers.filter((o) => o.shiftId === shiftId).length;

  updateStaff(db, 's0', { active: false });

  assert.deepEqual(db.shifts.find((s) => s.id === shiftId), before, 'status, pay and dates stay as recorded');
  assert.equal(db.offers.filter((o) => o.shiftId === shiftId).length, answers, 'the log keeps its record');

  // The load-time repair leaves a finished log alone too.
  refreshShifts(wrap(db));
  assert.deepEqual(db.shifts.find((s) => s.id === shiftId), before);
  assert.equal(groupViewByToken(wrap(db), detail.shift.shareToken).outcome, 'closed');
});

test('an older board with an inactive person on a shift repairs itself on load', () => {
  const db = testStore();
  db.staff[0].dailyRateCentavos = 80_000;
  const detail = createShift(db, { date: '2026-11-20', start: '07:00', end: '15:00', role: 'Barista' });
  const shiftId = detail.shift.id;
  respond(db, shiftId, 's0', 'yes');
  // What an old board looks like: the flag flipped before closing the loop.
  db.staff[0].active = false;
  assert.equal(db.shifts.find((s) => s.id === shiftId)!.filledBy, 's0');

  refreshShifts(wrap(db));

  const shift = db.shifts.find((s) => s.id === shiftId)!;
  assert.equal(shift.status, 'offered');
  assert.equal(shift.filledBy, null);
  assert.equal(shift.costCentavos, shift.rateBasisCentavos, 'no longer priced at the inactive person\'s rate');
  assert.ok(!db.offers.some((o) => o.staffId === 's0'));
});

test('the load-time cleanup leaves another business alone', () => {
  const db = emptyDb();
  createBusiness(db, { name: 'Carinderia A', type: 'food', headcount: 7 });
  const storeA = activeStore(db);
  addStaff(storeA, { name: 'Ana', mobile: '09170000000', dailyRateCentavos: 50_000 });
  const shiftA = createShift(storeA, { date: '2026-11-20', start: '07:00', end: '15:00', role: 'Barista' });
  respond(storeA, shiftA.shift.id, storeA.staff[0].id, 'yes');
  storeA.staff[0].active = false; // an old board: the flag flipped without cleanup

  createBusiness(db, { name: 'Carinderia B', type: 'food', headcount: 4 });
  const storeB = activeStore(db);
  addStaff(storeB, { name: 'Bela', mobile: '09170000001', dailyRateCentavos: 60_000 });
  const shiftB = createShift(storeB, { date: '2026-11-20', start: '07:00', end: '15:00', role: 'Barista' });
  respond(storeB, shiftB.shift.id, storeB.staff[0].id, 'yes');
  const bShift = { ...storeB.shifts.find((s) => s.id === shiftB.shift.id)! };
  const bOffers = storeB.offers.length;

  refreshShifts(db);

  assert.equal(storeA.shifts[0].status, 'offered', 'the inactive person\'s own business reopens');
  assert.equal(storeA.offers.length, 0, 'their offer is withdrawn there');
  assert.deepEqual(
    storeB.shifts.find((s) => s.id === shiftB.shift.id),
    bShift,
    'the other business keeps its status, pay and dates'
  );
  assert.equal(storeB.offers.length, bOffers, 'the other business keeps its offers');
  assert.equal(storeB.offers[0].response, 'yes', 'and keeps its answer');
});

test('a staff link for someone no longer on the team shows nothing', () => {
  const db = testStore();
  const detail = createShift(db, { date: '2026-11-20', start: '07:00', end: '15:00', role: 'Barista' });
  respond(db, detail.shift.id, 's1', 'yes');
  const offer = db.offers.find((o) => o.shiftId === detail.shift.id && o.staffId === 's1')!;
  db.staff[1].active = false;

  assert.throws(() => staffViewByToken(wrap(db), offer.token), /no longer on the team/);
});

test('a staff link resolves to that person and their take-home', () => {
  const db = testStore();
  const detail = createShift(db, { date: '2026-11-20', start: '07:00', end: '15:00', role: 'Barista' });
  respond(db, detail.shift.id, 's0', 'yes');
  const offer = db.offers.find((o) => o.shiftId === detail.shift.id && o.staffId === 's0')!;
  const view = staffViewByToken(wrap(db), offer.token);
  assert.equal(view.staff.name, 'Ana');
  assert.equal(view.takeHomeCentavos, 50_000);
  assert.equal(view.outcome, 'answered-yes');
});

test('opening a shift hands out no links and texts nobody', () => {
  const db = testStore();
  const detail = createShift(db, { date: '2026-11-20', start: '07:00', end: '15:00', role: 'Barista' });
  const opened = openShift(db, detail.shift.id);
  assert.equal(opened.shift.status, 'offered');
  assert.ok(opened.shift.shareToken, 'the one group link is still made');
  assert.equal(db.offers.length, 0, 'nobody was asked for one');

  // The group link is what answers now: everyone can tap their name there.
  assert.equal(groupViewByToken(wrap(db), opened.shift.shareToken).staff.length, 5);
});

test('opening again keeps the answers already in', () => {
  const db = testStore();
  const detail = createShift(db, { date: '2026-11-20', start: '07:00', end: '15:00', role: 'Barista', slots: 2 });
  openShift(db, detail.shift.id);
  respond(db, detail.shift.id, 's0', 'yes');
  const again = openShift(db, detail.shift.id);
  assert.equal(again.shift.status, 'offered');
  assert.equal(db.offers.length, 1, 'nobody was asked a second time');
  assert.equal(db.offers[0].response, 'yes');
});

test('ranking respects an unavailable weekday and explains fairness', () => {
  const db = testStore();
  db.staff[0].unavailableWeekdays = [5]; // Friday
  const detail = createShift(db, { date: '2026-11-20', start: '07:00', end: '15:00', role: 'Barista' });
  const ranked = rankCandidates(db, db.shifts.find((s) => s.id === detail.shift.id)!);
  assert.ok(!ranked.some((r) => r.staffId === 's0'));
  assert.ok(ranked.every((r) => r.reasons.some((reason) => reason.key === 'ask.reason.available')));
});

test('confirming notifies the winner and tells everyone else', () => {
  const db = testStore();
  const detail = createShift(db, { date: '2026-11-20', start: '07:00', end: '15:00', role: 'Barista' });
  const shiftId = detail.shift.id;
  respond(db, shiftId, 's0', 'yes');
  respond(db, shiftId, 's1', 'no');
  const offer = db.offers.find((o) => o.shiftId === shiftId && o.staffId === 's0')!;
  const confirmed = confirmOffer(db, shiftId, offer.id);
  assert.equal(confirmed.shift.status, 'confirmed');
  assert.ok(confirmed.shift.confirmedAt);
});

test('csv export neutralises every formula prefix', () => {
  const db = testStore();
  const notes = ["=cmd|' /C calc'!A0", '+63 917 000 0000', '-1+1', '@SUM(A1)', '\tTabbed'];
  notes.forEach((note, i) => {
    createShift(db, { date: `2026-11-${20 + i}`, start: '07:00', end: '15:00', role: 'Barista', note });
  });

  const rows = csv(db)
    .split('\n')
    .slice(1)
    .map((line) => line.split(','));

  notes.forEach((note, i) => {
    const date = `2026-11-${20 + i}`;
    const row = rows.find((cells) => cells[0] === date);
    assert.ok(row, `no csv row for ${date}`);
    assert.equal(row[row.length - 1], `'${note}`);
  });
});

test('closing a shift stops late answers from changing it', () => {
  const db = testStore();
  const detail = createShift(db, { date: '2026-11-20', start: '07:00', end: '15:00', role: 'Barista' });
  closeShift(db, detail.shift.id);
  const result = respond(db, detail.shift.id, 's2', 'yes');
  assert.equal(result.outcome, 'closed');
  assert.equal(db.shifts.find((s) => s.id === detail.shift.id)!.filledBy, null);
});

/** A date key counted from today, so the log tests never go stale as time passes. */
function dayFromToday(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('old logs clear out, abandoned drafts included, live ones stay', () => {
  const db = testStore();
  const shiftInput = (date: string) => ({ date, start: '07:00', end: '15:00', role: 'Barista' });

  const oldFilled = createShift(db, shiftInput(dayFromToday(-40)));
  respond(db, oldFilled.shift.id, 's0', 'yes');
  const oldDraft = createShift(db, shiftInput(dayFromToday(-31)));
  const recentDraft = createShift(db, shiftInput(dayFromToday(-5)));
  const upcomingDraft = createShift(db, shiftInput(dayFromToday(3)));
  const oldLive = createShift(db, shiftInput(dayFromToday(-90)));
  db.shifts.find((s) => s.id === oldLive.shift.id)!.status = 'offered';

  assert.equal(deleteOldLogs(db, 60), 0, 'the 90-day-old shift with links out is kept');
  assert.deepEqual(oldLogs(db.shifts, 30).map((s) => s.id).sort(), [oldFilled.shift.id, oldDraft.shift.id].sort(), 'the preview names exactly what the delete removes');
  assert.equal(deleteOldLogs(db, 30), 2, 'the old filled shift and the abandoned draft go');
  assert.deepEqual(
    db.shifts.map((s) => s.id).sort(),
    [recentDraft.shift.id, upcomingDraft.shift.id, oldLive.shift.id].sort(),
    'drafts still in play stay'
  );
  assert.ok(!db.offers.some((o) => o.shiftId === oldFilled.shift.id), 'its answers go with it');

  assert.throws(() => deleteOldLogs(db, 7), /30 or 60/);
});

test('the csv carries hours and what each person has taken', () => {
  const db = testStore();
  const pair = createShift(db, { date: '2026-11-26', start: '07:00', end: '15:00', role: 'Barista', slots: 2 });
  respond(db, pair.shift.id, 's0', 'yes');
  respond(db, pair.shift.id, 's1', 'yes');

  const lines = csv(db).split('\n');
  assert.equal(lines[0], 'date,start,end,role,status,filled_by,cost_pesos,hours,note');
  assert.match(lines[1], /,8,/, 'the shift row carries its hours');

  const summary = lines.slice(lines.indexOf('staff,shifts_taken,hours_taken') + 1);
  assert.deepEqual(summary.sort(), ['Ana,1,8.0', 'Jayson,1,8.0'], 'both people are credited');
});

test('removing a person who said yes reopens the job at the full rate', () => {
  const db = testStore();
  const detail = createShift(db, { date: dayFromToday(3), start: '07:00', end: '15:00', role: 'Barista' });
  const shiftId = detail.shift.id;
  respond(db, shiftId, 's0', 'yes');

  const filled = db.shifts.find((s) => s.id === shiftId)!;
  assert.equal(filled.status, 'filled');
  assert.equal(filled.filledBy, 's0');

  deleteStaff(db, 's0');

  const reopened = db.shifts.find((s) => s.id === shiftId)!;
  assert.equal(reopened.status, 'offered', 'the job needs someone again');
  assert.equal(reopened.filledBy, null);
  assert.equal(reopened.filledAt, null);
  assert.equal(db.offers.filter((o) => o.staffId === 's0').length, 0, 'their answers go with them');

  // Priced for an open slot, not at the pay of the person who left.
  const twin = createShift(db, { date: dayFromToday(3), start: '07:00', end: '15:00', role: 'Barista' });
  assert.equal(reopened.costCentavos, twin.shift.costCentavos);
});

test('removing one of two people leaves a two-slot job needing one more', () => {
  const db = testStore();
  db.staff[0].dailyRateCentavos = 80_000; // the person who leaves is the pricier one
  const detail = createShift(db, { date: dayFromToday(3), start: '07:00', end: '15:00', role: 'Barista', slots: 2 });
  const shiftId = detail.shift.id;
  respond(db, shiftId, 's0', 'yes');
  respond(db, shiftId, 's1', 'yes');

  const full = db.shifts.find((s) => s.id === shiftId)!;
  assert.equal(full.status, 'filled');
  const costWithTwo = full.costCentavos;

  deleteStaff(db, 's0');

  const reopened = db.shifts.find((s) => s.id === shiftId)!;
  assert.equal(reopened.status, 'offered', 'the slot nobody covers is open again');
  assert.equal(reopened.filledBy, 's1', 'the person still covering it keeps the shift');
  assert.equal(groupViewByToken(wrap(db), detail.shift.shareToken).needed, 1, 'the link asks for one more');
  assert.ok(reopened.costCentavos < costWithTwo, 'the open slot is no longer paid for');

  // Priced exactly like a two-slot job with only the remaining person on it.
  const twin = createShift(db, { date: dayFromToday(3), start: '07:00', end: '15:00', role: 'Barista', slots: 2 });
  respond(db, twin.shift.id, 's1', 'yes');
  assert.equal(reopened.costCentavos, db.shifts.find((s) => s.id === twin.shift.id)!.costCentavos);
});

test('removing a confirmed person reopens the job and clears the confirmation', () => {
  const db = testStore();
  const detail = createShift(db, { date: dayFromToday(3), start: '07:00', end: '15:00', role: 'Barista' });
  const shiftId = detail.shift.id;
  respond(db, shiftId, 's0', 'yes');
  confirmOffer(db, shiftId, db.offers.find((o) => o.shiftId === shiftId && o.staffId === 's0')!.id);

  const confirmed = db.shifts.find((s) => s.id === shiftId)!;
  assert.equal(confirmed.status, 'confirmed');
  assert.ok(confirmed.confirmedAt);

  deleteStaff(db, 's0');

  const reopened = db.shifts.find((s) => s.id === shiftId)!;
  assert.equal(reopened.status, 'offered', 'the job needs someone again');
  assert.equal(reopened.filledBy, null);
  assert.equal(reopened.filledAt, null);
  assert.equal(reopened.confirmedAt, null, 'no confirmation outlives the person who gave it');
  const twin = createShift(db, { date: dayFromToday(3), start: '07:00', end: '15:00', role: 'Barista' });
  assert.equal(reopened.costCentavos, twin.shift.costCentavos, 'priced for an open slot again');
});

test('a confirmed person leaving hands the job to the next yes', () => {
  const db = testStore();
  const detail = createShift(db, { date: dayFromToday(3), start: '07:00', end: '15:00', role: 'Barista' });
  const shiftId = detail.shift.id;
  respond(db, shiftId, 's0', 'yes');
  confirmOffer(db, shiftId, db.offers.find((o) => o.shiftId === shiftId && o.staffId === 's0')!.id);
  respond(db, shiftId, 's1', 'yes');

  deleteStaff(db, 's0');

  const shift = db.shifts.find((s) => s.id === shiftId)!;
  assert.equal(shift.status, 'filled', 'someone covers it, but nobody has confirmed');
  assert.equal(shift.filledBy, 's1');
  assert.equal(shift.confirmedAt, null, 'the old confirmation is gone');
});

test('deleting someone keeps the name and pay on their closed log', () => {
  const db = testStore();
  const detail = createShift(db, { date: dayFromToday(-1), start: '07:00', end: '15:00', role: 'Barista' });
  const shiftId = detail.shift.id;
  respond(db, shiftId, 's0', 'yes');
  confirmOffer(db, shiftId, db.offers.find((o) => o.shiftId === shiftId && o.staffId === 's0')!.id);
  closeShift(db, shiftId);
  const before = { ...db.shifts.find((s) => s.id === shiftId)! };
  assert.ok(before.costCentavos > 0);

  deleteStaff(db, 's0');

  assert.deepEqual(db.shifts.find((s) => s.id === shiftId), before, 'status, pay and dates are untouched');
  assert.ok(db.offers.some((o) => o.shiftId === shiftId && o.staffId === 's0'), 'the log keeps its record');
  const row = csv(db)
    .split('\n')
    .find((line) => line.startsWith(before.date))!;
  assert.match(row, /,closed,Ana,/, 'the csv still names who worked it');
  assert.deepEqual(state(wrap(db)).shifts[0].filledNames, ['Ana'], 'the board rows can still name who worked it');

  // A reload re-prices open jobs only, so the finished log survives it too.
  refreshShifts(wrap(db));
  assert.deepEqual(db.shifts.find((s) => s.id === shiftId), before);
});

test('text that already carries a replacement character is refused, not stored', () => {
  const db = testStore();

  assert.throws(
    () => addStaff(db, { name: 'Caf\uFFFD Niña', mobile: '09170000009', dailyRateCentavos: 50_000 }),
    /broken characters/
  );
  assert.throws(() => updateStaff(db, 's0', { roles: ['Bar\uFFFDista'] }), /broken characters/, 'roles are text too');
  assert.equal(db.staff.length, 5, 'nothing was added');
  assert.deepEqual(db.staff[0].roles, [], 'the good name and roles are untouched');

  // Accents, curly quotes and emoji are ordinary text and must still pass.
  const named = updateStaff(db, 's0', { name: 'Nena’s Café 👩‍🍳' });
  assert.equal(named.name, 'Nena’s Café 👩‍🍳');
});

test('a closed shift covered by two people names both of them in the csv', () => {
  const db = testStore();
  const date = dayFromToday(-2);
  const detail = createShift(db, { date, start: '07:00', end: '15:00', role: 'Barista', slots: 2 });
  const shiftId = detail.shift.id;
  respond(db, shiftId, 's0', 'yes');
  respond(db, shiftId, 's1', 'yes');
  closeShift(db, shiftId);
  deleteStaff(db, 's1');

  const row = csv(db)
    .split('\n')
    .find((line) => line.startsWith(date))!;
  assert.match(row, /,closed,"Ana, Jayson",/, 'the second name comes from its offer snapshot too');
  assert.deepEqual(state(wrap(db)).shifts[0].filledNames, ['Ana', 'Jayson'], 'csv and board rows agree');
});

test('deleting a shift removes its offers too', () => {
  const db = testStore();
  const detail = createShift(db, { date: '2026-11-20', start: '07:00', end: '15:00', role: 'Barista' });
  respond(db, detail.shift.id, 's0', 'yes');
  assert.ok(db.offers.length > 0);

  deleteShift(db, detail.shift.id);
  assert.equal(db.shifts.length, 0);
  assert.equal(db.offers.filter((o) => o.shiftId === detail.shift.id).length, 0);
  assert.throws(() => deleteShift(db, detail.shift.id), /Shift not found/);
});

test('each business keeps its own staff, shifts and selected profile', () => {
  const db = emptyDb();
  const first = createBusiness(db, { name: 'Carinderia A', type: 'food', headcount: 7 });
  const storeA = activeStore(db);
  addStaff(storeA, { name: 'Ana', mobile: '09170000000', dailyRateCentavos: 50_000 });
  createShift(storeA, { date: '2026-11-20', start: '07:00', end: '15:00', role: 'Barista' });

  createBusiness(db, { name: 'Carinderia B', type: 'food', headcount: 4 });
  assert.equal(state(db).businesses.length, 2);
  assert.equal(state(db).staff.length, 0);
  assert.equal(state(db).shifts.length, 0);

  switchBusiness(db, first.id);
  assert.equal(state(db).business?.name, 'Carinderia A');
  assert.equal(state(db).shifts.length, 1);
  assert.equal(state(db).staff.length, 1);

  deleteBusiness(db, first.id);
  assert.equal(state(db).businesses.length, 1);
  assert.equal(state(db).business?.name, 'Carinderia B');
});

test('an overnight shift is priced across both dates', () => {
  const db = testStore();
  const detail = createShift(db, { date: '2026-12-24', start: '22:00', end: '02:00', role: 'Closing' });
  assert.equal(detail.shift.breakdown?.overnight, true);
  assert.equal(detail.shift.breakdown?.hours, 4);
  assert.ok((detail.shift.breakdown?.totalCentavos ?? 0) > (50_000 / 8) * 4);
});

test('a second answer does not overwrite the first', () => {
  const db = testStore();
  const detail = createShift(db, { date: '2026-11-24', start: '07:00', end: '15:00', role: 'Barista' });
  respond(db, detail.shift.id, 's0', 'no');
  const flip = respond(db, detail.shift.id, 's0', 'yes');
  const offer = db.offers.find((o) => o.shiftId === detail.shift.id && o.staffId === 's0');
  assert.equal(offer?.response, 'no');
  assert.equal(flip.outcome, 'no');
  assert.equal(detail.shift.filledBy, null);
});

test('a late yes cannot be confirmed', () => {
  const db = testStore();
  const detail = createShift(db, { date: '2026-11-24', start: '07:00', end: '15:00', role: 'Barista' });
  openShift(db, detail.shift.id);
  respond(db, detail.shift.id, 's0', 'yes');
  const late = respond(db, detail.shift.id, 's1', 'yes');
  assert.equal(late.outcome, 'late');
  const lateOffer = db.offers.find((o) => o.shiftId === detail.shift.id && o.staffId === 's1')!;
  assert.throws(() => confirmOffer(db, detail.shift.id, lateOffer.id));
  assert.equal(detail.shift.status, 'filled');
  assert.equal(detail.shift.filledBy, 's0');
});

test('a late yes reads as late to that person, not as confirmed', () => {
  const db = testStore();
  const detail = createShift(db, { date: '2026-11-24', start: '07:00', end: '15:00', role: 'Barista' });
  openShift(db, detail.shift.id);
  respond(db, detail.shift.id, 's0', 'yes');
  respond(db, detail.shift.id, 's1', 'yes');
  const winnerOffer = db.offers.find((o) => o.shiftId === detail.shift.id && o.staffId === 's0')!;
  const lateOffer = db.offers.find((o) => o.shiftId === detail.shift.id && o.staffId === 's1')!;
  const confirmed = confirmOffer(db, detail.shift.id, winnerOffer.id);
  assert.deepEqual(
    confirmed.offers.filter((o) => o.covering).map((o) => o.id),
    [winnerOffer.id],
    'only the first yes covers it'
  );

  const winner = staffViewByToken(wrap(db), winnerOffer.token);
  const late = staffViewByToken(wrap(db), lateOffer.token);
  assert.equal(winner.outcome, 'answered-yes');
  assert.equal(late.outcome, 'late');
  assert.equal(late.winnerName, 'Ana');
});

test('an expired shift reads as closed, not as scooped', () => {
  const db = testStore();
  const detail = createShift(db, { date: '2026-11-24', start: '07:00', end: '15:00', role: 'Barista' });
  openShift(db, detail.shift.id);
  detail.shift.createdAt = new Date(Date.now() - 2 * 60 * 60_000).toISOString();
  const token = makeToken(db.secret, db.business.id, detail.shift.id, 's0');

  const view = staffViewByToken(wrap(db), token);
  assert.equal(view.shift.status, 'expired');
  assert.equal(view.outcome, 'closed');
  assert.equal(view.winnerName, null);
  assert.equal(groupViewByToken(wrap(db), detail.shift.shareToken).outcome, 'closed');
});

test('an expired shift refuses the answer it is telling people is too late', () => {
  const db = testStore();
  const detail = createShift(db, { date: '2026-11-24', start: '07:00', end: '15:00', role: 'Barista' });
  openShift(db, detail.shift.id);
  detail.shift.createdAt = new Date(Date.now() - 2 * 60 * 60_000).toISOString();

  const result = respond(db, detail.shift.id, 's0', 'yes');
  assert.equal(result.outcome, 'closed');
  assert.equal(detail.shift.status, 'expired');
  assert.equal(detail.shift.filledBy, null);
  assert.equal(db.offers.filter((o) => o.shiftId === detail.shift.id).length, 0, 'the answer was not recorded');
});

test('opening again restarts the 45-minute window instead of leaving the old countdown', () => {
  const db = testStore();
  const detail = createShift(db, { date: '2026-11-24', start: '07:00', end: '15:00', role: 'Barista', slots: 2 });
  const shift = openShift(db, detail.shift.id).shift;
  respond(db, shift.id, 's0', 'yes');

  // Opened again at minute 40, with one answer in and one slot still to fill.
  const old = new Date(Date.now() - 40 * 60_000).toISOString();
  shift.createdAt = old;

  const res = openShift(db, shift.id);
  assert.notEqual(res.shift.createdAt, old, 'the countdown starts again');
  assert.ok(Date.now() - new Date(res.shift.createdAt).getTime() < 5_000);
  assert.equal(res.shift.status, 'offered');
  assert.equal(shiftDetail(db, shift.id).shift.status, 'offered', 'still live after the restart');

  // An expired shift is reopened the same way.
  shift.createdAt = new Date(Date.now() - 2 * 60 * 60_000).toISOString();
  assert.equal(shiftDetail(db, shift.id).shift.status, 'expired');
  const reopened = openShift(db, shift.id);
  assert.equal(reopened.shift.status, 'offered');
  assert.ok(Date.now() - new Date(reopened.shift.createdAt).getTime() < 5_000);
});

test('a holiday shift keeps the cost it was posted with when the exemption setting changes', () => {
  const db = testStore();
  const date = dayFromToday(0);
  db.holidays = [{ date, name: 'Test Holiday', kind: 'regular' }];
  // No fixed rest day, so the shift is priced on the holiday alone.
  db.business.restDay = null;
  // The shop pays the holiday premium Art. 94 lets a 7-person food business skip.
  db.business.honorExemptPremiums = true;

  const detail = createShift(db, { date, start: '07:00', end: '15:00', role: 'Barista' });
  const shiftId = detail.shift.id;
  assert.equal(detail.costPreview!.payable.totalCentavos, 100_000, 'double pay while it is honored');

  respond(db, shiftId, 's0', 'yes');
  const yes = db.offers.find((o) => o.shiftId === shiftId && o.staffId === 's0')!;
  confirmOffer(db, shiftId, yes.id);
  const posted = { ...db.shifts.find((s) => s.id === shiftId)! };
  assert.equal(posted.status, 'confirmed');
  assert.equal(posted.costCentavos, 100_000);

  // Settings → "pay exempt premiums anyway" switched off.
  db.business.honorExemptPremiums = false;

  const stored = db.shifts.find((s) => s.id === shiftId)!;
  assert.equal(stored.costCentavos, posted.costCentavos, 'the recorded cost is not rewritten');
  assert.equal(stored.breakdown?.totalCentavos, posted.breakdown?.totalCentavos, 'nor the breakdown it explains');

  const now = shiftDetail(db, shiftId).costPreview!;
  assert.equal(now.payable.gate.holidayPayApplies, false, 'Art. 94: a 7-person food shop is exempt');
  assert.equal(now.payable.totalCentavos, 50_000, "the detail prices it with today's rules");
  assert.equal(now.ifHonored.totalCentavos, 100_000, 'the premium is still shown, never hidden');

  const row = csv(db)
    .split('\n')
    .find((line) => line.startsWith(date))!;
  assert.match(row, /,1000\.00,/, 'the csv still explains the recorded amount');
  const boardRow = state(wrap(db)).shifts.find((s) => s.id === shiftId)!;
  assert.equal(boardRow.costCentavos, 100_000, 'so does the board row the log is built from');
});

test('a reload re-prices an unanswered job; an answered or closed job keeps its pay', () => {
  const db = wrap(testStore());
  const store = db.businesses[0];
  const date = dayFromToday(-2);
  store.holidays = [{ date, name: 'Test Holiday', kind: 'regular' }];
  store.business.restDay = null;
  store.business.honorExemptPremiums = true;

  const shift = (id: string) => store.shifts.find((s) => s.id === id)!;
  // Each shift gets its own start and end, so its csv row can be picked out by them.
  const row = (id: string) => {
    const s = shift(id);
    return csv(store)
      .split('\n')
      .find((line) => line.startsWith(`${s.date},${s.start},${s.end}`))!;
  };

  // Nobody has answered it, so it follows the settings on the next load.
  const open = createShift(store, { date, start: '06:00', end: '14:00', role: 'Barista' });
  store.business.honorExemptPremiums = false;
  refreshShifts(db);
  assert.equal(shift(open.shift.id).costCentavos, 50_000, 'an unanswered job follows the settings');
  assert.match(row(open.shift.id), /,500\.00,/, 'and its csv row moves with it');

  // Someone said yes and confirmed: the pay they agreed at stands.
  store.business.honorExemptPremiums = true;
  const answered = createShift(store, { date, start: '07:00', end: '15:00', role: 'Barista' });
  respond(store, answered.shift.id, 's0', 'yes');
  confirmOffer(store, answered.shift.id, store.offers.find((o) => o.shiftId === answered.shift.id && o.staffId === 's0')!.id);
  assert.equal(shift(answered.shift.id).costCentavos, 100_000, 'posted at double pay while honored');
  store.business.honorExemptPremiums = false;
  refreshShifts(db);
  assert.equal(shift(answered.shift.id).status, 'confirmed');
  assert.equal(shift(answered.shift.id).costCentavos, 100_000, 'a confirmed job keeps the pay it was agreed at');
  assert.match(row(answered.shift.id), /,1000\.00,/, 'and its csv row keeps the recorded amount');

  // A yes nobody has confirmed yet is an answer too.
  store.business.honorExemptPremiums = true;
  const filled = createShift(store, { date, start: '08:00', end: '16:00', role: 'Barista' });
  respond(store, filled.shift.id, 's1', 'yes');
  store.business.honorExemptPremiums = false;
  refreshShifts(db);
  assert.equal(shift(filled.shift.id).status, 'filled');
  assert.equal(shift(filled.shift.id).costCentavos, 100_000, 'a filled job keeps the pay it was answered at');
  assert.match(row(filled.shift.id), /,1000\.00,/, 'and its csv row keeps the recorded amount');

  // A closed log is never re-priced.
  store.business.honorExemptPremiums = true;
  closeShift(store, answered.shift.id);
  refreshShifts(db);
  assert.equal(shift(answered.shift.id).costCentavos, 100_000, 'a closed log is never re-priced');
  assert.match(row(answered.shift.id), /,1000\.00,/, 'nor its csv row');
});

test('a reload re-prices a job whose answer no longer holds', () => {
  const db = wrap(testStore());
  const store = db.businesses[0];
  const date = dayFromToday(-2);
  store.holidays = [{ date, name: 'Test Holiday', kind: 'regular' }];
  store.business.restDay = null;
  store.business.honorExemptPremiums = true;

  const detail = createShift(store, { date, start: '07:00', end: '15:00', role: 'Barista' });
  respond(store, detail.shift.id, 's0', 'yes');
  confirmOffer(store, detail.shift.id, store.offers.find((o) => o.staffId === 's0')!.id);
  assert.equal(store.shifts[0].costCentavos, 100_000, 'agreed at double pay while honored');

  // A board saved after the answer was lost but still marked confirmed, as a manual edit
  // or an older version could leave it: no load-time repair fills that in for us.
  store.offers = store.offers.filter((o) => o.shiftId !== detail.shift.id);
  store.business.honorExemptPremiums = false;
  assert.equal(store.shifts[0].costCentavos, 100_000, 'the saved board still carries the agreed pay');

  refreshShifts(db);

  assert.equal(store.shifts[0].status, 'offered', 'nobody covers it any more');
  assert.equal(store.shifts[0].costCentavos, 50_000, "so the same load prices it with today's rules");
  const row = csv(store)
    .split('\n')
    .find((line) => line.startsWith(date))!;
  assert.match(row, /,500\.00,/, 'and its csv row follows the reopened job');
});

test('the detail prices every slot, so a two-person shift is not shown at one rate', () => {
  const db = testStore();
  updateStaff(db, 's1', { dailyRateCentavos: 60_000 });
  const detail = createShift(db, { date: dayFromToday(3), start: '07:00', end: '15:00', role: 'Barista', slots: 2 });
  respond(db, detail.shift.id, 's0', 'yes');
  respond(db, detail.shift.id, 's1', 'yes');

  const live = shiftDetail(db, detail.shift.id).costPreview!;
  assert.equal(live.payable.totalCentavos, 110_000, 'both people, each at their own rate');
  assert.equal(live.payable.totalCentavos, db.shifts[0].costCentavos, 'the card agrees with the record');
});
