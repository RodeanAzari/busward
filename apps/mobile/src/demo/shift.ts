import { ScheduleItem, type DemoFrame } from '@bustle/shared';
import { addDays, transitToday } from '../class-entry/dates';
import { torontoSecsOfDay } from '../today/time';

// Demo mode's clock (CLAUDE.md §2.4 #13, §12.1). The bundle was recorded on a fake clock; the
// phone replays it moved in time by `shift`, so the commute is always just ahead of the viewer,
// wherever and whenever they are. The rules, all in one place:
//
// 1. Instants: every ISO instant in the bundle moves by `shift` (whole minutes, so class and
//    bus times stay on the minute). `shift = demo start − anchor`, rounded down to a minute.
// 2. Frames: the one shown is the latest whose shifted `at` ≤ now. Before the first frame the
//    first is shown; after the last, the last stays (its buses simply pass).
// 3. Dates: the screens show Toronto clock times (today/time.ts) and compare dates in Toronto
//    (`transitToday`), never the phone's zone, so dates move by Toronto calendar days:
//    - `today.date` is always the viewer's Toronto date now. Today's screen only shows a plan
//      whose date is today (screen-state.ts), so a demo started at 23:58 keeps showing its
//      commute after midnight. Its times may then be after midnight: that is the truth of a
//      demo started that late.
//    - `service_date` moves by the days between the anchor's Toronto date and the shifted
//      anchor's (`dayOffset`). It is only a key on the screens.
//    - A schedule item is moved the way its own class start moves: its start time is the
//      shifted instant's Toronto clock, and its weekdays and dates move by the days that start
//      moved. So Schedule shows the class on the day and at the time Today's commute serves,
//      and Today's "class at 9:30" (classStartAt) still matches the shifted `target_at`.
//    - `paused_until` moves by `dayOffset`.
//    A DST change between the recording and the viewer's day can put the class an hour off its
//    commute on the Schedule tab only; Today's times come from the instants and stay right.

const MINUTE = 60_000;
const DAY = 86_400;

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Keys whose value is a service date (YYYY-MM-DD), moved by whole days. */
const DATE_KEYS = new Set(['service_date']);

/** The shift (ms, whole minutes) that puts `fromIso` at `toMs` or up to a minute before it. */
export function demoShift(fromIso: string, toMs: number): number {
  return Math.floor((toMs - Date.parse(fromIso)) / MINUTE) * MINUTE;
}

export function shiftInstant(iso: string, shiftMs: number): string {
  return new Date(Date.parse(iso) + shiftMs).toISOString();
}

function daysBetween(a: string, b: string): number {
  const ms = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((ms(b) - ms(a)) / 86_400_000);
}

/** Toronto calendar days from the anchor's date to the shifted anchor's date. */
export function dayOffset(anchorIso: string, shiftMs: number): number {
  const anchor = Date.parse(anchorIso);
  return daysBetween(transitToday(new Date(anchor)), transitToday(new Date(anchor + shiftMs)));
}

/**
 * A recorded API answer moved in time: instants by `shiftMs`, service dates by `days`. Returns
 * plain JSON; the caller parses it with the route's schema, so the result is typed and checked.
 */
export function shiftValue(value: unknown, shiftMs: number, days: number): unknown {
  if (typeof value === 'string') {
    return INSTANT.test(value) && !Number.isNaN(Date.parse(value))
      ? shiftInstant(value, shiftMs)
      : value;
  }
  if (Array.isArray(value)) return value.map((v) => shiftValue(v, shiftMs, days));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        DATE_KEYS.has(k) && typeof v === 'string' && DATE.test(v)
          ? addDays(v, days)
          : shiftValue(v, shiftMs, days),
      ]),
    );
  }
  return value;
}

/** Rule 2: the frame on screen at `nowMs`. `frames` is non-empty and in time order. */
export function frameAt<F extends Pick<DemoFrame, 'at'>>(
  frames: readonly [F, ...F[]],
  shiftMs: number,
  nowMs: number,
): F {
  let shown = frames[0];
  for (const f of frames) {
    if (Date.parse(f.at) + shiftMs > nowMs) break;
    shown = f;
  }
  return shown;
}

/** Seconds after Toronto midnight, to the second, for an instant in ms. */
function torontoSecsExact(ms: number): number {
  return torontoSecsOfDay(ms) + (Math.floor(ms / 1000) % 60);
}

const rotateWeekday = (w: number, days: number) => ((((w - 1 + days) % 7) + 7) % 7) + 1;

/** Rule 3 for a schedule item: moved as its class start on the anchor's day moves. */
export function shiftScheduleItem(
  item: ScheduleItem,
  anchorIso: string,
  shiftMs: number,
): ScheduleItem {
  const anchor = Date.parse(anchorIso);
  const start = anchor + (item.start_secs - torontoSecsExact(anchor)) * 1000 + shiftMs;
  const days = daysBetween(transitToday(new Date(anchor)), transitToday(new Date(start)));
  const startSecs = torontoSecsExact(start);
  return ScheduleItem.parse({
    ...item,
    weekdays: item.weekdays.map((w) => rotateWeekday(w, days)),
    start_secs: startSecs,
    // A class moved to end after midnight ends at midnight: the schema keeps a class in one day.
    end_secs: Math.min(DAY, startSecs + (item.end_secs - item.start_secs)),
    first_date: addDays(item.first_date, days),
    last_date: addDays(item.last_date, days),
    exdates: item.exdates.map((d) => addDays(d, days)),
  });
}
