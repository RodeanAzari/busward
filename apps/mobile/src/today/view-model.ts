import type { ScheduleItem, TodayOption, TodayResponse } from '@bustle/shared';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { formatClock, meridiemOf, minutesUntil, torontoSecsOfDay } from './time';

// What the daily screens show, from GET /v1/today (CLAUDE.md §5) and the schedule. Pure, so the
// rules are tested without rendering.

export type Commute = TodayResponse['commutes'][number];

/**
 * - `upcoming`: a bus to show.
 * - `no_route`: the planner found nothing (§5.2 step 7): said in the app, never by push.
 * - `expired`: the monitor found no bus that still gets there (after a cancellation or "I
 *   missed it").
 * - `skipped`, `finished`: not the next thing to do.
 */
export type CommuteStatus = 'upcoming' | 'no_route' | 'expired' | 'skipped' | 'finished';

/** Server states a skip is accepted in (apps/server/src/api/skips.ts SKIPPABLE, minus SKIPPED). */
const SKIPPABLE = new Set(['PLANNED', 'MONITORING', 'HEADS_UP_SENT', 'NO_ROUTE', 'REPLANNED']);

export interface CommuteView {
  readonly id: string;
  readonly kind: 'outbound' | 'return';
  readonly status: CommuteStatus;
  /** The class, if it is still in the schedule. */
  readonly item: ScheduleItem | null;
  readonly targetAt: string;
  /** The bus to take: the primary (outbound) or the next bus home not yet gone (return). */
  readonly option: TodayOption | null;
  readonly backup: { readonly option: TodayOption; readonly minutesLate: number } | null;
  readonly walkInsteadMinutes: number | null;
  /** Return trips: the buses home after `option`. */
  readonly laterBuses: readonly TodayOption[];
  readonly lastBus: TodayOption | null;
  readonly canSkip: boolean;
  readonly canReportMissed: boolean;
}

const passed = (at: string, now: number) => Date.parse(at) <= now;

/** The next bus home that has not left yet, then the ones after it. */
function returnBuses(c: Commute, now: number): TodayOption[] {
  const all = [...c.next, ...(c.last_bus === null ? [] : [c.last_bus])];
  if (all.length === 0 && c.primary !== null) all.push(c.primary);
  const seen = new Set<string>();
  return all.filter((o) => {
    const key = o.legs[0]?.trip_id ?? o.leave_at;
    if (seen.has(key) || passed(o.leave_at, now)) return false;
    seen.add(key);
    return true;
  });
}

function statusOf(c: Commute, buses: readonly TodayOption[], now: number): CommuteStatus {
  if (c.state === 'SKIPPED') return 'skipped';
  if (c.kind === 'return') {
    if (c.next.length === 0 && c.last_bus === null && c.primary === null) {
      return passed(c.target_at, now) ? 'finished' : 'no_route';
    }
    return buses.length === 0 ? 'finished' : 'upcoming';
  }
  if (c.state === 'NO_ROUTE' || c.primary === null) {
    return passed(c.target_at, now) ? 'finished' : 'no_route';
  }
  if (c.state === 'EXPIRED') return passed(c.target_at, now) ? 'finished' : 'expired';
  // Shown until the student should have reached the building, so "I missed it" still works
  // after the bus has gone (the monitor marks it DONE once it leaves the stop).
  return passed(c.primary.door_arrival_at, now) ? 'finished' : 'upcoming';
}

export function viewCommute(
  c: Commute,
  items: readonly ScheduleItem[] | undefined,
  now: number,
): CommuteView {
  const buses = c.kind === 'return' ? returnBuses(c, now) : [];
  const status = statusOf(c, buses, now);
  const option = c.kind === 'return' ? (buses[0] ?? null) : c.primary;
  return {
    id: c.id,
    kind: c.kind,
    status,
    item: items?.find((i) => i.id === c.item_id) ?? null,
    targetAt: c.target_at,
    option: status === 'upcoming' ? option : null,
    backup:
      c.kind === 'outbound' && c.backup !== null
        ? { option: c.backup.option, minutesLate: c.backup.minutes_late }
        : null,
    walkInsteadMinutes: c.walk_instead_minutes,
    laterBuses: buses.slice(1).filter((o) => o !== c.last_bus),
    lastBus: c.last_bus,
    canSkip: SKIPPABLE.has(c.state) && status !== 'finished',
    canReportMissed: c.kind === 'outbound' && status === 'upcoming',
  };
}

/** The commute to show first, and the rest of today (finished ones left out). */
export function splitToday(
  today: TodayResponse,
  items: readonly ScheduleItem[] | undefined,
  now: number,
): { next: CommuteView | null; later: CommuteView[] } {
  const views = today.commutes
    .map((c) => viewCommute(c, items, now))
    .filter((v) => v.status !== 'finished');
  const nextIndex = views.findIndex((v) => v.status !== 'skipped');
  if (nextIndex === -1) return { next: null, later: views };
  return {
    next: views[nextIndex] ?? null,
    later: views.filter((_, i) => i !== nextIndex),
  };
}

// ---- Wording

const s = strings.today;

/** "Route 2" from a GTFS route_id. LTC's ids are zero-padded ("02"); the padding is dropped. */
export function routeName(routeId: string): string {
  return fill(s.route, { route: routeId.replace(/^0+(?=\d)/, '') });
}

/**
 * The class's start as an instant. The server gives `target_at` (class start − arrive buffer)
 * and the schedule gives the start as Toronto seconds of the day; the buffer is the gap between
 * the two on the clock (0–60 min, SettingsUpdate). Null if they do not fit together (the class
 * changed since planning).
 */
export function classStartAt(targetAt: string, startSecs: number): string | null {
  const gap = startSecs - torontoSecsOfDay(targetAt);
  if (gap < 0 || gap > 60 * 60) return null;
  return new Date(
    Date.parse(targetAt) - (Date.parse(targetAt) % 60_000) + gap * 1000,
  ).toISOString();
}

/** Minutes after class start the student reaches the building; negative is early. */
export function minutesVsClass(doorArrivalAt: string, classStart: string): number {
  return Math.ceil((Date.parse(doorArrivalAt) - Date.parse(classStart)) / 60_000);
}

/** "10 min before class", "right at the start of class", "6 min late for class". */
export function classTimingText(minutesAfterStart: number): string {
  if (minutesAfterStart > 0) return fill(s.timing.late, { minutes: minutesAfterStart });
  if (minutesAfterStart < 0) return fill(s.timing.early, { minutes: -minutesAfterStart });
  return s.timing.onTime;
}

/** The backup and what it costs (§2.4 item 2): "Backup: 8:55, you'd be 6 min late". */
export function backupText(backup: { option: TodayOption; minutesLate: number }): string {
  const time = formatClock(backup.option.legs[0]?.depart_at ?? backup.option.leave_at);
  return backup.minutesLate > 0
    ? fill(s.backup.late, { time, minutes: backup.minutesLate })
    : fill(s.backup.onTime, { time });
}

/** The hero's accent block: "Leave in 12 min", "Leave now", or "Leave at 2:15 p.m.". */
export function leaveCountdown(
  leaveAt: string,
  now: number,
): { label: string; value: string; unit: string } {
  const minutes = minutesUntil(leaveAt, now);
  if (minutes <= 0) return { label: s.countdown.leave, value: s.countdown.now, unit: '' };
  if (minutes < 60) return { label: s.countdown.leaveIn, value: String(minutes), unit: s.min };
  return { label: s.countdown.leaveAt, value: formatClock(leaveAt), unit: meridiemOf(leaveAt) };
}
