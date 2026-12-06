import type { BusinessType, Holiday } from './types.ts';

export const RULES_VERSION = 'DOLE-BWC-2026.1';

export type DayKind =
  | 'ordinary'
  | 'rest'
  | 'special'
  | 'special_rest'
  | 'double_special'
  | 'regular'
  | 'regular_rest'
  | 'double_regular';

/** DOLE Handbook on Workers' Statutory Monetary Benefits, equivalent-pay table. */
export const MULTIPLIERS: Record<DayKind, number> = {
  ordinary: 1.0,
  rest: 1.3,
  special: 1.3,
  special_rest: 1.5,
  double_special: 1.5,
  regular: 2.0,
  regular_rest: 2.6,
  double_regular: 3.0,
};

export const NSD_MULTIPLIER = 1.1;
export const OT_MULTIPLIER = 1.25;
export const OT_PREMIUM_DAY_MULTIPLIER = 1.3;
export const HOURS_PER_DAY = 8;

export interface RuleProfile {
  type: BusinessType;
  headcount: number;
  /** Owner policy: still pay the premium even when the law exempts the shop. */
  honorExemptPremiums: boolean;
}

export interface GateReason {
  benefit: 'holiday' | 'nsd' | 'sild';
  applies: boolean;
  article: string;
}

export interface Gate {
  retailOrService: boolean;
  holidayPayApplies: boolean;
  nsdApplies: boolean;
  sildApplies: boolean;
  reasons: GateReason[];
}

/**
 * Entitlement gate (spec §4.1). Retail and service establishments (a carinderia is a
 * service establishment) are exempt from holiday pay under 10 workers and from NSD at
 * 5 or fewer. This decides whether a premium is *required*, never whether it is shown.
 */
export function entitlementGate(p: RuleProfile): Gate {
  const retailOrService = p.type === 'retail_service' || p.type === 'food';
  const holidayPayApplies = !(retailOrService && p.headcount < 10);
  const nsdApplies = !(retailOrService && p.headcount <= 5);
  const sildApplies = !(retailOrService && p.headcount <= 10);
  return {
    retailOrService,
    holidayPayApplies,
    nsdApplies,
    sildApplies,
    reasons: [
      { benefit: 'holiday', applies: holidayPayApplies, article: 'Labor Code Art. 94(a)' },
      { benefit: 'nsd', applies: nsdApplies, article: 'Omnibus Rules, Book III, Rule II' },
      { benefit: 'sild', applies: sildApplies, article: 'Handbook on Workers’ Statutory Monetary Benefits, Book III' },
    ],
  };
}

export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).getDay();
}

export function dateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function dayKindFor(date: string, isRestDay: boolean, holidays: Record<string, Holiday | undefined>): DayKind {
  const h = holidays[date];
  if (!h) return isRestDay ? 'rest' : 'ordinary';
  if (h.kind === 'regular') return isRestDay ? 'regular_rest' : 'regular';
  if (h.kind === 'double_regular') return 'double_regular';
  if (h.kind === 'double_special') return 'double_special';
  return isRestDay ? 'special_rest' : 'special';
}

export interface ShiftInput {
  date: string;
  start: string;
  end: string;
  dailyRateCentavos: number;
  restDay: number | null;
  holidays: Record<string, Holiday | undefined>;
  profile: RuleProfile;
}

export interface CostSegment {
  date: string;
  time: string;
  hours: number;
  dayKind: DayKind;
  dayMultiplier: number;
  night: boolean;
  overtime: boolean;
  amountCentavos: number;
}

export interface CostResult {
  hours: number;
  otHours: number;
  nightHours: number;
  baseCentavos: number;
  premiumCentavos: number;
  totalCentavos: number;
  effectiveMultiplier: number;
  segments: CostSegment[];
  gate: Gate;
  dayKind: DayKind;
  overnight: boolean;
  holidayName: string | null;
  holidayPayApplied: boolean;
  nsdApplied: boolean;
  dailyRateCentavos: number;
}

function toDate(date: string, time: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, 0, 0);
}

/**
 * Hour-segmented computation (spec §4.3): each hour of the shift is priced with that
 * hour's day multiplier (holiday/rest day for the hour's own calendar date), night
 * differential (10pm–6am) and overtime premium once the shift passes 8 hours.
 */
export function computeShift(input: ShiftInput): CostResult {
  const gate = entitlementGate(input.profile);
  const holidayPayApplies = gate.holidayPayApplies || input.profile.honorExemptPremiums;
  const nsdApplies = gate.nsdApplies || input.profile.honorExemptPremiums;

  const start = toDate(input.date, input.start);
  let end = toDate(input.date, input.end);
  if (end.getTime() <= start.getTime()) end = new Date(end.getTime() + 86_400_000);

  const hourly = input.dailyRateCentavos / HOURS_PER_DAY;
  const segments: CostSegment[] = [];
  let worked = 0;
  let otHours = 0;
  let nightHours = 0;
  let total = 0;
  let holidayPayApplied = false;
  let nsdApplied = false;

  let cursor = start;
  let guard = 0;
  while (cursor < end && guard++ < 96) {
    const nextHour = new Date(cursor);
    nextHour.setMinutes(0, 0, 0);
    nextHour.setHours(nextHour.getHours() + 1);
    const blockEnd = new Date(Math.min(nextHour.getTime(), end.getTime()));
    let remaining = (blockEnd.getTime() - cursor.getTime()) / 3_600_000;

    const key = dateKey(cursor);
    const isRest = input.restDay !== null && cursor.getDay() === input.restDay;
    const kind = dayKindFor(key, isRest, input.holidays);
    const m = holidayPayApplies ? MULTIPLIERS[kind] : isRest ? MULTIPLIERS.rest : 1;
    if (m > 1 && kind !== 'rest') holidayPayApplied = true;

    const hour = cursor.getHours();
    const isNight = nsdApplies && (hour >= 22 || hour < 6);
    if (isNight) nsdApplied = true;

    const push = (portion: number, overtime: boolean) => {
      const ot = overtime ? (m > 1 ? OT_PREMIUM_DAY_MULTIPLIER : OT_MULTIPLIER) : 1;
      const amount = hourly * portion * m * (isNight ? NSD_MULTIPLIER : 1) * ot;
      total += amount;
      worked += portion;
      if (overtime) otHours += portion;
      if (isNight) nightHours += portion;
      segments.push({
        date: key,
        time: `${String(hour).padStart(2, '0')}:00`,
        hours: portion,
        dayKind: kind,
        dayMultiplier: m,
        night: isNight,
        overtime,
        amountCentavos: Math.round(amount),
      });
    };

    const beforeOT = Math.max(0, Math.min(remaining, HOURS_PER_DAY - worked));
    if (beforeOT > 0) {
      push(beforeOT, false);
      remaining -= beforeOT;
    }
    if (remaining > 0) push(remaining, true);

    cursor = blockEnd;
  }

  const hours = (end.getTime() - start.getTime()) / 3_600_000;
  const totalCentavos = Math.round(total);
  const baseCentavos = Math.round(hourly * hours);
  const startKind = dayKindFor(
    input.date,
    input.restDay !== null && weekdayOf(input.date) === input.restDay,
    input.holidays
  );

  return {
    hours,
    otHours,
    nightHours,
    baseCentavos,
    premiumCentavos: totalCentavos - baseCentavos,
    totalCentavos,
    effectiveMultiplier: baseCentavos > 0 ? totalCentavos / baseCentavos : 1,
    segments: mergeSegments(segments),
    gate,
    dayKind: startKind,
    overnight: dateKey(end) !== dateKey(start),
    holidayName: input.holidays[input.date]?.name ?? null,
    holidayPayApplied,
    nsdApplied,
    dailyRateCentavos: input.dailyRateCentavos,
  };
}

function mergeSegments(segments: CostSegment[]): CostSegment[] {
  const out: CostSegment[] = [];
  for (const seg of segments) {
    const prev = out[out.length - 1];
    if (prev && prev.date === seg.date && prev.dayKind === seg.dayKind && prev.night === seg.night && prev.overtime === seg.overtime) {
      const hours = prev.hours + seg.hours;
      const amount = prev.amountCentavos + seg.amountCentavos;
      out[out.length - 1] = { ...prev, hours, amountCentavos: amount, time: `${prev.time}–${addHour(seg.time)}` };
    } else {
      out.push({ ...seg });
    }
  }
  return out;
}

function addHour(time: string): string {
  const [h] = time.split(':').map(Number);
  return `${String((h + 1) % 24).padStart(2, '0')}:00`;
}

/** Cost as the owner would pay it, plus the same shift priced with every premium honoured. */
export function computeWithPolicy(input: ShiftInput): { payable: CostResult; ifHonored: CostResult } {
  const payable = computeShift(input);
  if (input.profile.honorExemptPremiums) return { payable, ifHonored: payable };
  const ifHonored = computeShift({ ...input, profile: { ...input.profile, honorExemptPremiums: true } });
  return { payable, ifHonored };
}

export function holidayMap(holidays: Holiday[]): Record<string, Holiday | undefined> {
  const map: Record<string, Holiday | undefined> = {};
  for (const h of holidays) map[h.date] = h;
  return map;
}
