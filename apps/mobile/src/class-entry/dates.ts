import { TRANSIT_TZ } from '@bustle/shared';
import { strings } from '../strings';
import { fill } from '../strings/format';

// Date range of a class typed by hand. There is no academic calendar yet (H6, M2), so a new
// class runs from today for DEFAULT_RANGE_WEEKS weeks, shown on the form so the student can
// change it. Never Western's real term dates from memory (DECISIONS.md 2026-11-25, M6 class
// entry). M2 replaces the default with the current term from the academic calendar.

/** How long a new class runs when the student does not change the dates. */
export const DEFAULT_RANGE_WEEKS = 16;

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Today's date in America/Toronto (CLAUDE.md §4.2), as YYYY-MM-DD. `now` is injected for tests. */
export function transitToday(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TRANSIT_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: 'year' | 'month' | 'day') => {
    const value = parts.find((p) => p.type === type)?.value;
    if (value === undefined) throw new Error(`Intl gave no ${type}`);
    return value;
  };
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** A real calendar date in YYYY-MM-DD form (2027-02-29 is not). */
export function isIsoDate(text: string): boolean {
  const m = ISO.exec(text);
  if (m === null) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

/** Calendar arithmetic on YYYY-MM-DD dates (no time zone involved). */
export function addDays(iso: string, days: number): string {
  if (!isIsoDate(iso)) throw new Error('not a date');
  const [y, mo, d] = iso.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, mo - 1, d + days)).toISOString().slice(0, 10);
}

/** The range a new class gets: today through the day before the same weekday 16 weeks on. */
export function defaultDateRange(today: string): { firstDate: string; lastDate: string } {
  return { firstDate: today, lastDate: addDays(today, DEFAULT_RANGE_WEEKS * 7 - 1) };
}

/** "Nov 25, 2026". Text that is not a date is shown as typed. */
export function formatDate(iso: string): string {
  if (!isIsoDate(iso)) return iso;
  const [year, month, day] = iso.split('-').map(Number) as [number, number, number];
  const s = strings.classEntry;
  const months = s.months as Readonly<Record<string, string>>;
  return fill(s.date, { month: months[`m${String(month)}`] ?? '', day, year });
}
