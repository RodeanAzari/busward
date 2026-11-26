import { TRANSIT_TZ } from '@bustle/shared';
import { strings } from '../strings';
import { fill } from '../strings/format';

// Clock times for the daily screens, always in America/Toronto (CLAUDE.md §4.2), whatever zone
// the phone is in. Uses Intl, as class entry does (src/class-entry/dates.ts), not Temporal:
// Hermes may not have Temporal (OPEN_QUESTIONS Q27).

const s = strings.today;

let formatter: Intl.DateTimeFormat | undefined;

/** Hour (0–23) and minute of an instant on the Toronto clock. */
export function torontoClock(at: string | number): { hour: number; minute: number } {
  formatter ??= new Intl.DateTimeFormat('en-CA', {
    timeZone: TRANSIT_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(new Date(at));
  const part = (type: 'hour' | 'minute') => {
    const value = parts.find((p) => p.type === type)?.value;
    if (value === undefined) throw new Error(`Intl gave no ${type}`);
    return Number(value);
  };
  // Some engines write midnight as 24 even with h23.
  return { hour: part('hour') % 24, minute: part('minute') };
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

/** The ISO instant `secs` seconds after `at`. */
export function shiftInstant(at: string, secs: number): string {
  return new Date(Date.parse(at) + secs * 1000).toISOString();
}

/** "Thursday, November 26" for a YYYY-MM-DD service date. */
export function formatDayHeading(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (m === null) return isoDate;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // getUTCDay: 0 = Sunday; the strings use ISO weekdays, 1 = Monday.
  const isoWeekday = ((new Date(Date.UTC(y, mo - 1, d)).getUTCDay() + 6) % 7) + 1;
  const days = s.weekdays as Readonly<Record<string, string>>;
  const months = s.months as Readonly<Record<string, string>>;
  return fill(s.dayHeading, {
    weekday: days[`d${String(isoWeekday)}`] ?? '',
    month: months[`m${String(mo)}`] ?? '',
    day: d,
  });
}
