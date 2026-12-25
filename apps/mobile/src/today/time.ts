import { TRANSIT_TZ } from '@busward/shared';
import { strings } from '../strings';
import { isIsoDate, isoWeekdayOf } from '../class-entry/dates';
import { fill } from '../strings/format';

// Clock times for the daily screens, always in America/Toronto (CLAUDE.md §4.2), whatever zone
// the phone is in. Temporal, as everywhere else (src/polyfills/temporal.ts on the phone, Q27).

const s = strings.today;

/** An instant from an ISO string with an offset or Z, or from epoch milliseconds. */
function toInstant(at: string | number): Temporal.Instant {
  return typeof at === 'number'
    ? Temporal.Instant.fromEpochMilliseconds(at)
    : Temporal.Instant.from(at);
}

/** Hour (0–23) and minute of an instant on the Toronto clock. */
export function torontoClock(at: string | number): { hour: number; minute: number } {
  const { hour, minute } = toInstant(at).toZonedDateTimeISO(TRANSIT_TZ);
  return { hour, minute };
}

/** Seconds after Toronto midnight for an instant (no DST correction needed for display). */
export function torontoSecsOfDay(at: string | number): number {
  const { hour, minute } = torontoClock(at);
  return hour * 3600 + minute * 60;
}

/** 12-hour "8:41" from seconds of the day, without a.m./p.m. (as on the reference screens). */
export function formatSecsOfDay(secs: number): string {
  const minutes = Math.floor(secs / 60) % (24 * 60);
  const h24 = Math.floor(minutes / 60);
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12)}:${String(minutes % 60).padStart(2, '0')}`;
}

/** "8:41" for an instant on the Toronto clock. */
export function formatClock(at: string | number): string {
  return formatSecsOfDay(torontoSecsOfDay(at));
}

/** "a.m." or "p.m." for an instant on the Toronto clock. */
export function meridiemOf(at: string | number): string {
  return torontoClock(at).hour >= 12 ? s.pm : s.am;
}

/** Whole minutes from `now` until `at`, rounded down (a countdown never promises extra time). */
export function minutesUntil(at: string, now: number): number {
  return Math.floor((Date.parse(at) - now) / 60_000);
}

/** "Thursday, November 26" for a YYYY-MM-DD service date. */
export function formatDayHeading(isoDate: string): string {
  if (!isIsoDate(isoDate)) return isoDate;
  const [, month, day] = isoDate.split('-').map(Number) as [number, number, number];
  const days = s.weekdays as Readonly<Record<string, string>>;
  const months = s.months as Readonly<Record<string, string>>;
  return fill(s.dayHeading, {
    // The strings use ISO weekdays, 1 = Monday.
    weekday: days[`d${String(isoWeekdayOf(isoDate))}`] ?? '',
    month: months[`m${String(month)}`] ?? '',
    day,
  });
}
