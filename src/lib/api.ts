import { t } from './i18n.ts';
import type {
  AuthStatus,
  Business,
  GroupView,
  ShiftDetail,
  Staff,
  StaffView,
  State,
} from './types.ts';

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const message = (data as { error?: string } | null)?.error ?? t('common.error');
    throw new ApiError(res.status, message);
  }
  return data as T;
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** Copy for a failed action, with the throttled-link case spelled out. */
export function errorText(err: unknown): string {
  if (err instanceof ApiError && err.status === 429) return t('common.tooMany');
  return err instanceof Error ? err.message : t('common.error');
}

export const api = {
  auth: () => req<AuthStatus>('/auth'),
  login: (password: string) =>
    req<{ state: State }>('/auth/login', { method: 'POST', body: JSON.stringify({ password }) }),
  /** First run only: creates the owner password. */
  setupOwner: (password: string) =>
    req<{ state: State }>('/auth/setup', { method: 'POST', body: JSON.stringify({ password }) }),
  changePassword: (current: string, password: string) =>
    req<{ ok: true }>('/auth/password', { method: 'POST', body: JSON.stringify({ current, password }) }),
  logout: () => req<{ ok: true }>('/auth/logout', { method: 'POST', body: '{}' }),
  state: () => req<State>('/state'),
  saveBusiness: (body: Partial<Business>) =>
    req<{ business: Business; state: State }>('/business', { method: 'PUT', body: JSON.stringify(body) }),
  createBusiness: (body: Partial<Business>) =>
    req<{ business: Business; state: State }>('/businesses', { method: 'POST', body: JSON.stringify(body) }),
  switchBusiness: (id: string) =>
    req<State>('/businesses/active', { method: 'PUT', body: JSON.stringify({ id }) }),
  deleteBusiness: (id: string) => req<State>(`/businesses/${id}`, { method: 'DELETE' }),
  deleteOldLogs: (days: number) =>
    req<{ removed: number; state: State }>('/logs/prune', { method: 'POST', body: JSON.stringify({ days }) }),
  saveSettings: (body: Partial<Business>) =>
    req<{ business: Business; state: State }>('/settings', { method: 'PUT', body: JSON.stringify(body) }),
  addStaff: (body: Partial<Staff>) =>
    req<{ staff: Staff; state: State }>('/staff', { method: 'POST', body: JSON.stringify(body) }),
  updateStaff: (id: string, body: Partial<Staff>) =>
    req<{ staff: Staff; state: State }>(`/staff/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteStaff: (id: string) => req<{ state: State }>(`/staff/${id}`, { method: 'DELETE' }),
  createShift: (body: { date: string; start: string; end: string; role: string; slots: number; note: string }) =>
    req<ShiftDetail>('/shifts', { method: 'POST', body: JSON.stringify(body) }),
  shift: (id: string) => req<ShiftDetail>(`/shifts/${id}`),
  sendOffers: (id: string) =>
    req<{ sent: number; detail: ShiftDetail }>(`/shifts/${id}/offers`, { method: 'POST', body: '{}' }),
  resend: (id: string) =>
    req<{ sent: number; detail: ShiftDetail }>(`/shifts/${id}/resend`, { method: 'POST', body: '{}' }),
  confirm: (id: string, offerId: string) =>
    req<ShiftDetail>(`/shifts/${id}/confirm`, { method: 'POST', body: JSON.stringify({ offerId }) }),
  close: (id: string) => req<ShiftDetail>(`/shifts/${id}/close`, { method: 'POST', body: '{}' }),
  deleteShift: (id: string) => req<{ state: State }>(`/shifts/${id}`, { method: 'DELETE' }),
  staffView: (token: string) => req<StaffView>(`/s/${token}`),
  respondStaff: (token: string, response: 'yes' | 'no') =>
    req<{ outcome: string; winnerName: string | null; view: StaffView }>(`/s/${token}/respond`, {
      method: 'POST',
      body: JSON.stringify({ response }),
    }),
  groupView: (token: string) => req<GroupView>(`/g/${token}`),
  respondGroup: (token: string, staffId: string, response: 'yes' | 'no') =>
    req<{ outcome: string; winnerName: string | null; view: GroupView }>(`/g/${token}/respond`, {
      method: 'POST',
      body: JSON.stringify({ staffId, response }),
    }),
  addHoliday: (body: { date: string; name: string; kind: string }) =>
    req<{ state: State }>('/holidays', { method: 'POST', body: JSON.stringify(body) }),
  deleteHoliday: (date: string) => req<{ state: State }>(`/holidays/${encodeURIComponent(date)}`, { method: 'DELETE' }),
  reset: () => req<State>('/reset', { method: 'POST', body: '{}' }),
};
