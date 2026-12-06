import type { Holiday } from './types.ts';

export interface RegionInfo {
  code: string;
  name: string;
  /** Daily minimum wage in centavos. null = we don't have a verified figure on file. */
  minWageCentavos: number | null;
  /** Lower band some wage orders set for small retail/service shops. */
  smallBusinessMinWageCentavos: number | null;
  smallBusinessMaxHeadcount: number | null;
}

/**
 * Minimum-wage reference only — never payroll. Figures change with every wage order;
 * the NCR band below is the one stated in the spec (₱755 non-agri from 26 Sep 2026,
 * ₱718 for retail/service with ≤15 workers). Everything else is left null on purpose:
 * an empty reference is honest, a stale invented number is not.
 */
export const REGIONS: RegionInfo[] = [
  { code: 'NCR', name: 'Metro Manila (NCR)', minWageCentavos: 75500, smallBusinessMinWageCentavos: 71800, smallBusinessMaxHeadcount: 15 },
  { code: 'CAR', name: 'Cordillera (CAR)', minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: 'R1', name: 'Region I — Ilocos', minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: 'R2', name: 'Region II — Cagayan Valley', minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: 'R3', name: 'Region III — Central Luzon', minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: 'R4A', name: 'Region IV-A — CALABARZON', minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: 'R4B', name: 'MIMAROPA', minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: 'R5', name: 'Region V — Bicol', minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: 'R6', name: 'Region VI — Western Visayas', minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: 'R7', name: 'Region VII — Central Visayas', minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: 'R8', name: 'Region VIII — Eastern Visayas', minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: 'R9', name: 'Region IX — Zamboanga', minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: 'R10', name: 'Region X — Northern Mindanao', minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: 'R11', name: 'Region XI — Davao', minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: 'R12', name: 'Region XII — SOCCSKSARGEN', minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: 'R13', name: 'Region XIII — Caraga', minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: 'BARMM', name: 'BARMM', minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
];

export function regionByCode(code: string): RegionInfo | undefined {
  return REGIONS.find((r) => r.code === code);
}

/**
 * 2026 holiday seed, in English. Proclamations move every year — Settings lets the owner
 * edit this list, and the README says the same thing. `double_regular` / `double_special`
 * are for days where two holidays land together.
 */
export const DEFAULT_HOLIDAYS: Holiday[] = [
  { date: '2026-01-01', name: 'New Year’s Day', kind: 'regular' },
  { date: '2026-02-17', name: 'Chinese New Year', kind: 'special' },
  { date: '2026-02-25', name: 'EDSA People Power', kind: 'special' },
  { date: '2026-03-20', name: 'Eid’l Fitr', kind: 'special' },
  { date: '2026-04-02', name: 'Maundy Thursday', kind: 'regular' },
  { date: '2026-04-03', name: 'Good Friday', kind: 'regular' },
  { date: '2026-04-04', name: 'Black Saturday', kind: 'special' },
  { date: '2026-04-09', name: 'Day of Valor', kind: 'regular' },
  { date: '2026-05-01', name: 'Labor Day', kind: 'regular' },
  { date: '2026-05-27', name: 'Eid’l Adha', kind: 'special' },
  { date: '2026-06-12', name: 'Independence Day', kind: 'regular' },
  { date: '2026-08-21', name: 'Ninoy Aquino Day', kind: 'special' },
  { date: '2026-08-31', name: 'National Heroes Day', kind: 'regular' },
  { date: '2026-11-01', name: 'All Saints’ Day', kind: 'special' },
  { date: '2026-11-30', name: 'Bonifacio Day', kind: 'regular' },
  { date: '2026-12-08', name: 'Immaculate Conception', kind: 'special' },
  { date: '2026-12-24', name: 'Christmas Eve', kind: 'special' },
  { date: '2026-12-25', name: 'Christmas Day', kind: 'regular' },
  { date: '2026-12-30', name: 'Rizal Day', kind: 'regular' },
  { date: '2026-12-31', name: 'Last Day of the Year', kind: 'special' },
];
