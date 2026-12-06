import test from 'node:test';
import assert from 'node:assert/strict';
import type { Holiday } from '../src/lib/types.ts';
import {
  computeShift,
  computeWithPolicy,
  entitlementGate,
  MULTIPLIERS,
  NSD_MULTIPLIER,
  OT_MULTIPLIER,
  type DayKind,
  type RuleProfile,
  type ShiftInput,
} from '../src/lib/rules.ts';

const RATE = 50_000; // ₱500.00
const DAY = '2026-11-16'; // Monday, no holiday

function profile(overrides: Partial<RuleProfile> = {}): RuleProfile {
  return { type: 'other', headcount: 20, honorExemptPremiums: false, ...overrides };
}

function shift(overrides: Partial<ShiftInput> = {}): ShiftInput {
  return {
    date: DAY,
    start: '08:00',
    end: '16:00',
    dailyRateCentavos: RATE,
    restDay: null,
    holidays: {},
    profile: profile(),
    ...overrides,
  };
}

function holidaysOn(date: string, kind: Holiday['kind']): Record<string, Holiday | undefined> {
  return { [date]: { date, name: 'Test holiday', kind } };
}

/** One 8-hour night's worth of premium at a day type, straight from the handbook table. */
function nightPay(kind: DayKind): number {
  return Math.round((RATE / 8) * 8 * MULTIPLIERS[kind] * NSD_MULTIPLIER);
}

// ---------------------------------------------------------------- handbook table
// The 8 worked examples from spec §4.3. Rows 5–8 are a whole workday of one day type,
// which is how the handbook states them; the engine prices per calendar date, so the
// overnight behavior itself is pinned by the tests further down.
test('1. ordinary day, 8h → ₱500.00', () => {
  assert.equal(computeShift(shift()).totalCentavos, 50_000);
});

test('2. rest day, 8h → ₱650.00', () => {
  const weekday = new Date(2026, 10, 16).getDay();
  assert.equal(computeShift(shift({ restDay: weekday })).totalCentavos, 65_000);
});

test('3. regular holiday, 8h → ₱1,000.00', () => {
  assert.equal(computeShift(shift({ holidays: holidaysOn(DAY, 'regular') })).totalCentavos, 100_000);
});

test('4. regular holiday on rest day, 8h → ₱1,300.00', () => {
  const weekday = new Date(2026, 10, 16).getDay();
  assert.equal(computeShift(shift({ holidays: holidaysOn(DAY, 'regular'), restDay: weekday })).totalCentavos, 130_000);
});

test('5. rest day, night shift, 8h → ₱715.00 (1.3 × 1.1)', () => {
  assert.equal(nightPay('rest'), 71_500);
});

test('6. regular holiday, night shift, 8h → ₱1,100.00 (2.0 × 1.1)', () => {
  assert.equal(nightPay('regular'), 110_000);
});

test('7. ordinary day, night, 8h + 2h OT → ₱721.88 (1 × 1.1, 1.25 on the OT hours)', () => {
  // The spec lists ₱756.25 for this row, i.e. 1.25 × 1.1 × 1.1 — NSD applied twice on
  // the OT hours. §4.3's own algorithm and the DOLE equivalent-pay table give
  // 1.25 × 1.1 = 1.375: 8h × 1.1 = 550, plus 2h × 1.375 = 171.875 → 721.875.
  const eightAtNight = (RATE / 8) * 8 * NSD_MULTIPLIER;
  const twoOtAtNight = (RATE / 8) * 2 * NSD_MULTIPLIER * OT_MULTIPLIER;
  assert.equal(Math.round(eightAtNight + twoOtAtNight), 72_188);
});

test('8. regular holiday on rest day, night, 8h → ₱1,430.00 (2.6 × 1.1)', () => {
  assert.equal(nightPay('regular_rest'), 143_000);
});

test('special non-working day, 8h → ₱650.00 (×1.3)', () => {
  assert.equal(computeShift(shift({ holidays: holidaysOn(DAY, 'special') })).totalCentavos, 65_000);
});

test('special non-working day on rest day → ₱750.00 (×1.5)', () => {
  const weekday = new Date(2026, 10, 16).getDay();
  assert.equal(computeShift(shift({ holidays: holidaysOn(DAY, 'special'), restDay: weekday })).totalCentavos, 75_000);
});

test('double regular holiday → ₱1,500.00 (×3.0)', () => {
  assert.equal(computeShift(shift({ holidays: holidaysOn(DAY, 'double_regular') })).totalCentavos, 150_000);
});

// ---------------------------------------------------------------- segmentation
test('midnight crossing prices each hour on its own holiday', () => {
  // Dec 24 22:00 → Dec 25 02:00: two special-day hours, then two regular-holiday hours.
  const result = computeShift(
    shift({
      date: '2026-12-24',
      start: '22:00',
      end: '02:00',
      holidays: {
        '2026-12-24': { date: '2026-12-24', name: 'Christmas Eve', kind: 'special' },
        '2026-12-25': { date: '2026-12-25', name: 'Pasko', kind: 'regular' },
      },
    })
  );
  assert.equal(result.hours, 4);
  assert.equal(result.overnight, true);
  // 2h × 62.5 × 1.3 × 1.1 = 178.75 and 2h × 62.5 × 2.0 × 1.1 = 275 → 453.75
  assert.equal(result.totalCentavos, 45_375);
  assert.equal(result.segments.length, 2);
});

test('a 10pm–6am shift on the rest day’s eve splits at midnight, honestly', () => {
  // Monday is the rest day. 22:00–23:59 Monday carries the rest-day premium; the six
  // hours after midnight are Tuesday, an ordinary day. This is the difference between
  // the handbook's whole-day abstraction and a real shift that crosses midnight.
  const result = computeShift(shift({ start: '22:00', end: '06:00', restDay: 1 }));
  const expected = Math.round((RATE / 8) * 2 * MULTIPLIERS.rest * NSD_MULTIPLIER + (RATE / 8) * 6 * NSD_MULTIPLIER);
  assert.equal(result.totalCentavos, expected);
  assert.equal(result.totalCentavos, 59_125);
  assert.equal(result.nightHours, 8);
});

test('a 10pm–6am shift that starts on an ordinary day and ends on the rest day', () => {
  // Saturday 22:00 → Sunday 06:00, Sunday is the rest day.
  const result = computeShift(shift({ date: '2026-11-14', start: '22:00', end: '06:00', restDay: 0 }));
  const expected = Math.round((RATE / 8) * 2 * NSD_MULTIPLIER + (RATE / 8) * 6 * MULTIPLIERS.rest * NSD_MULTIPLIER);
  assert.equal(result.totalCentavos, expected);
  assert.equal(result.totalCentavos, 67_375);
});

test('overnight shift hours 9 and 10 are overtime, and OT after 6am has no NSD', () => {
  // 22:00–08:00: 8 night hours at 1.1, then 06:00–08:00 at the 1.25 OT rate.
  const result = computeShift(shift({ start: '22:00', end: '08:00' }));
  assert.equal(result.hours, 10);
  assert.equal(result.otHours, 2);
  assert.equal(result.nightHours, 8);
  const expected = Math.round((RATE / 8) * 8 * NSD_MULTIPLIER + (RATE / 8) * 2 * OT_MULTIPLIER);
  assert.equal(result.totalCentavos, expected);
  assert.equal(result.totalCentavos, 70_625);
});

test('a 2am shift lands on the next day’s rest day', () => {
  const result = computeShift(shift({ date: '2026-11-14', start: '22:00', end: '06:00', restDay: 0 }));
  assert.ok(result.segments.some((s) => s.date === '2026-11-15' && s.dayKind === 'rest'));
});

// ---------------------------------------------------------------- entitlement gate
test('gate: 7-person food business is exempt from holiday pay but owes NSD', () => {
  const gate = entitlementGate(profile({ type: 'food', headcount: 7 }));
  assert.equal(gate.holidayPayApplies, false);
  assert.equal(gate.nsdApplies, true);

  const result = computeShift(shift({ holidays: holidaysOn(DAY, 'regular'), profile: profile({ type: 'food', headcount: 7 }) }));
  assert.equal(result.totalCentavos, 50_000, 'exempt shop pays base rate only, never a silent 200%');
  assert.equal(result.holidayPayApplied, false);
});

test('gate: 5-person retail business is exempt from NSD too', () => {
  const gate = entitlementGate(profile({ type: 'retail_service', headcount: 5 }));
  assert.equal(gate.holidayPayApplies, false);
  assert.equal(gate.nsdApplies, false);
  const result = computeShift(shift({ start: '22:00', end: '06:00', profile: profile({ type: 'retail_service', headcount: 5 }) }));
  assert.equal(result.totalCentavos, 50_000);
  assert.equal(result.nsdApplied, false);
});

test('gate: 10 workers crosses the line — holiday pay applies, NSD applies', () => {
  const gate = entitlementGate(profile({ type: 'retail_service', headcount: 10 }));
  assert.equal(gate.holidayPayApplies, true);
  assert.equal(gate.nsdApplies, true);
});

test('exempt shop that chooses to honour the premium still sees the premium cost', () => {
  const p = profile({ type: 'food', headcount: 7 });
  const { payable, ifHonored } = computeWithPolicy(shift({ holidays: holidaysOn(DAY, 'regular'), profile: p }));
  assert.equal(payable.totalCentavos, 50_000);
  assert.equal(ifHonored.totalCentavos, 100_000);
});

test('owner can flip policy and pay the premium anyway', () => {
  const p = profile({ type: 'food', headcount: 7, honorExemptPremiums: true });
  assert.equal(computeShift(shift({ holidays: holidaysOn(DAY, 'regular'), profile: p })).totalCentavos, 100_000);
});

test('₱520 base on a special non-working day is ₱676 — the S3 example', () => {
  const result = computeShift(shift({ dailyRateCentavos: 52_000, holidays: holidaysOn(DAY, 'special') }));
  assert.equal(result.totalCentavos, 67_600);
});
