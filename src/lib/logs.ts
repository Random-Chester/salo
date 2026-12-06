import { dateKey } from './rules.ts';
import type { Shift } from './types.ts';

/**
 * What a log cleanup removes: every shift dated before the cutoff, except one with links
 * out, which is still live. Shared so the screen can name the shifts before they are deleted.
 */
export function oldLogs(shifts: Shift[], days: number, today = new Date()): Shift[] {
  const cutoff = new Date(today);
  cutoff.setDate(cutoff.getDate() - days);
  const key = dateKey(cutoff);
  return shifts.filter((s) => s.date < key && s.status !== 'offered');
}
