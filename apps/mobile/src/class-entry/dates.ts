import { transitDate } from '@bustle/shared';
import { strings } from '../strings';
import { fill } from '../strings/format';

// Date range of a class typed by hand. There is no academic calendar yet (H6, M2), so a new
// class runs from today for DEFAULT_RANGE_WEEKS weeks, shown on the form so the student can
// change it. Never Western's real term dates from memory (DECISIONS.md 2026-11-25, M6 class
// entry). M2 replaces the default with the current term from the academic calendar.
//
// Dates use Temporal through the shared time wrapper (CLAUDE.md §8); the phone gets Temporal
// from src/polyfills/temporal.ts where Hermes has none (OPEN_QUESTIONS Q27).

/** How long a new class runs when the student does not change the dates. */
export const DEFAULT_RANGE_WEEKS = 16;

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Today's date in America/Toronto (CLAUDE.md §4.2), as YYYY-MM-DD. `now` is injected for tests. */
export function transitToday(now: Date): string {
  return transitDate(Temporal.Instant.fromEpochMilliseconds(now.getTime())).toString();
}

/** A YYYY-MM-DD date, or null if the text is not a real calendar date (2027-02-29 is not). */
function plainDate(text: string): Temporal.PlainDate | null {
  // The pattern first: Temporal also reads other forms (20261125, a date with a time).
  if (!ISO.test(text)) return null;
  try {
    return Temporal.PlainDate.from(text, { overflow: 'reject' });
  } catch {
    return null;
  }
}

function dateOrThrow(iso: string): Temporal.PlainDate {
  const date = plainDate(iso);
  if (date === null) throw new Error('not a date');
  return date;
}

/** A real calendar date in YYYY-MM-DD form (2027-02-29 is not). */
export function isIsoDate(text: string): boolean {
  return plainDate(text) !== null;
}

/** Calendar arithmetic on YYYY-MM-DD dates (no time zone involved). */
export function addDays(iso: string, days: number): string {
  return dateOrThrow(iso).add({ days }).toString();
}

/** Whole days from date `a` to date `b` (negative when `b` is earlier). */
export function daysBetween(a: string, b: string): number {
  return dateOrThrow(a).until(dateOrThrow(b), { largestUnit: 'days' }).days;
}

/** ISO weekday of a YYYY-MM-DD date: 1 Monday … 7 Sunday. */
export function isoWeekdayOf(iso: string): number {
  return dateOrThrow(iso).dayOfWeek;
}

/** The range a new class gets: today through the day before the same weekday 16 weeks on. */
export function defaultDateRange(today: string): { firstDate: string; lastDate: string } {
  return { firstDate: today, lastDate: addDays(today, DEFAULT_RANGE_WEEKS * 7 - 1) };
}

/** "Nov 25, 2026". Text that is not a date is shown as typed. */
export function formatDate(iso: string): string {
  const date = plainDate(iso);
  if (date === null) return iso;
  const { year, month, day } = date;
  const s = strings.classEntry;
  const months = s.months as Readonly<Record<string, string>>;
  return fill(s.date, { month: months[`m${String(month)}`] ?? '', day, year });
}
