import type { CostResult } from './rules.ts';

export type BusinessType = 'retail_service' | 'food' | 'other';

export interface Business {
  id: string;
  name: string;
  type: BusinessType;
  headcount: number;
  region: string;
  /** Wage reference only; null when we have no verified figure. */
  minWageCentavos: number | null;
  cutoffDays: 15 | 30;
  restDay: number | null;
  honorExemptPremiums: boolean;
  createdAt: string;
}

export interface Staff {
  id: string;
  name: string;
  /** Kept for the owner's records and for calling the person — nothing is sent to it. */
  mobile: string;
  dailyRateCentavos: number;
  restDay: number | null;
  roles: string[];
  unavailableWeekdays: number[];
  active: boolean;
  hiredAt: string;
}

export type HolidayKind = 'regular' | 'special' | 'double_regular' | 'double_special';

export interface Holiday {
  date: string;
  name: string;
  kind: HolidayKind;
}

export type ShiftStatus = 'draft' | 'offered' | 'filled' | 'confirmed' | 'expired' | 'closed';

export interface Shift {
  id: string;
  date: string;
  start: string;
  end: string;
  role: string;
  slots: number;
  note: string;
  status: ShiftStatus;
  costCentavos: number;
  costIfHonoredCentavos: number;
  rateBasisCentavos: number;
  breakdown: CostResult | null;
  createdAt: string;
  filledBy: string | null;
  /** Names at the time, so a row still reads after the person is removed. Filled by the server. */
  filledNames?: string[];
  filledAt: string | null;
  confirmedAt: string | null;
  closedAt: string | null;
  shareToken: string;
}

export interface Offer {
  id: string;
  shiftId: string;
  staffId: string;
  rank: number;
  sentAt: string | null;
  respondedAt: string | null;
  response: 'yes' | 'no' | null;
  confirmedAt: string | null;
  token: string;
  /** The name at the time, kept so a closed log survives the person being removed. */
  staffName?: string;
}

/** Everything one business owns: its profile, its people, its shifts. */
export interface BusinessStore {
  business: Business;
  /** Signs this business's share links, so one shop's links never open another's. */
  secret: string;
  staff: Staff[];
  holidays: Holiday[];
  shifts: Shift[];
  offers: Offer[];
}

export interface BusinessSummary {
  id: string;
  name: string;
}

export interface Db {
  businesses: BusinessStore[];
  activeBusinessId: string | null;
  rulesVersion: string;
  /** The owner's password, hashed. Absent until the owner sets one. */
  owner?: OwnerCredentials;
  /** Signs the owner's session cookie, so a restart does not sign them out. */
  sessionSecret?: string;
}

export interface OwnerCredentials {
  salt: string;
  hash: string;
}

/** What the client needs to decide between the sign-in screen and the board. */
export interface AuthStatus {
  configured: boolean;
  signedIn: boolean;
}

export interface Reason {
  key: string;
  vars?: Record<string, string | number>;
}

export interface RankedCandidate {
  staffId: string;
  name: string;
  dailyRateCentavos: number;
  reasons: Reason[];
  score: number;
  weekShifts: number;
}

export interface ShiftDetail {
  shift: Shift;
  /** `covering` is true only while the yes is one of the answers filling the slots. */
  offers: (Offer & { staffName: string; covering: boolean })[];
  rank: RankedCandidate[];
  groupLink: string;
  winnerName: string | null;
  costPreview: { payable: CostResult; ifHonored: CostResult } | null;
}

export interface WeekStats {
  covered: number;
  unfilled: number;
  medianFillMinutes: number | null;
  totalCostCentavos: number;
  fairness: { name: string; role: string; count: number; total: number } | null;
}

export interface State {
  businesses: BusinessSummary[];
  business: Business | null;
  staff: Staff[];
  shifts: Shift[];
  holidays: Holiday[];
  stats: WeekStats;
  rulesVersion: string;
}

export interface GroupView {
  shift: Shift;
  staff: { id: string; name: string; responded: 'yes' | 'no' | null }[];
  businessName: string;
  outcome: 'open' | 'filled' | 'closed';
  winnerName: string | null;
  /** People still required before the shift is covered. */
  needed: number;
  takeHomeCentavos: number;
}

export interface StaffView {
  shift: Shift;
  staff: { id: string; name: string };
  offer: { id: string; response: 'yes' | 'no' | null; respondedAt: string | null } | null;
  outcome: 'open' | 'answered-yes' | 'answered-no' | 'late' | 'closed';
  winnerName: string | null;
  takeHomeCentavos: number;
  businessName: string;
  consent: string;
}
