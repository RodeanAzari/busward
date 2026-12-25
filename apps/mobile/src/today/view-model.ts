import type { AcademicCalendar } from '@busward/campus/calendar';
import { calendarDay, keptOn } from '@busward/campus/class-days';
import type {
  ScheduleItem,
  TodayForecast,
  TodayOption,
  TodayResponse,
  TodayWeather,
} from '@busward/shared';
import { occursOn } from '../schedule/week';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { forecastBus, scheduledBus, type ShownBus } from './live';
import { formatClock, meridiemOf, minutesUntil, torontoSecsOfDay } from './time';

// What the daily screens show, from GET /v1/today (CLAUDE.md §5) and the schedule. Pure, so the
// rules are tested without rendering. Once the live monitor has started on a commute, its
// `monitor` decides the bus, backup and times shown (the ones the push uses); before that, and
// for trips home, the plan's timetabled times are shown as scheduled.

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
  /**
   * The bus to take, with the times to show: the bus the monitor is watching (outbound; the
   * plan's primary before it starts) or the next bus home not yet gone (return).
   */
  readonly bus: ShownBus | null;
  /** The next option and what it costs (§2.4 item 2). Left out when it no longer works. */
  readonly backup: { readonly bus: ShownBus; readonly minutesLate: number } | null;
  /** Whether the monitor's forecast used a fresh live feed; null before the monitor starts. */
  readonly feed: 'live' | 'not_live' | null;
  readonly walkInsteadMinutes: number | null;
  /**
   * Walk minutes to the boarding stop from the position the phone sent in the trip window
   * (founder decision 2026-12-07); null when the server used none, or is older than that.
   */
  readonly positionWalkMin: number | null;
  /**
   * Walking minutes the server added for rain or snow in the forecast (P2-5), already in the
   * monitor's times; null when none, before the monitor starts, and for trips home.
   */
  readonly weather: TodayWeather | null;
  /**
   * An earlier bus to suggest because the planned one has often been too late for class (P2-1),
   * while it can still be caught; else null. Timetabled; alerts stay on the planned bus.
   */
  readonly earlierBus: ShownBus | null;
  /** Return trips: the buses home after `bus`. */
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

function statusOf(
  c: Commute,
  buses: readonly TodayOption[],
  bus: ShownBus | null,
  now: number,
): CommuteStatus {
  if (c.state === 'SKIPPED') return 'skipped';
  if (c.kind === 'return') {
    if (c.next.length === 0 && c.last_bus === null && c.primary === null) {
      return passed(c.target_at, now) ? 'finished' : 'no_route';
    }
    return buses.length === 0 ? 'finished' : 'upcoming';
  }
  if (c.state === 'NO_ROUTE' || bus === null) {
    return passed(c.target_at, now) ? 'finished' : 'no_route';
  }
  if (c.state === 'EXPIRED' || c.monitor?.phase === 'EXPIRED') {
    return passed(c.target_at, now) ? 'finished' : 'expired';
  }
  // Shown until the student should have reached the building, so "I missed it" still works
  // after the bus has gone (the monitor marks it DONE once it leaves the stop).
  return passed(bus.doorArrivalAt, now) ? 'finished' : 'upcoming';
}

/** The monitor's forecast for `option`, if it is for that bus; else the timetable. */
function shown(option: TodayOption, f: TodayForecast | null | undefined): ShownBus {
  return f !== null && f !== undefined && f.trip_id === option.legs[0]?.trip_id
    ? forecastBus(option, f)
    : scheduledBus(option);
}

/** Minutes late for class (never negative), as the server words the backup (choose.ts). */
function minutesLateFor(bus: ShownBus, classStart: string | null, fallback: number): number {
  if (classStart === null) return fallback;
  return Math.max(0, minutesVsClass(bus.doorArrivalAt, classStart));
}

function outboundBuses(c: Commute, item: ScheduleItem | null): Pick<CommuteView, 'bus' | 'backup'> {
  const m = c.monitor;
  if (m === null || m === undefined) {
    return {
      bus: c.primary === null ? null : scheduledBus(c.primary),
      backup:
        c.backup === null
          ? null
          : { bus: scheduledBus(c.backup.option), minutesLate: c.backup.minutes_late },
    };
  }
  const classStart = item === null ? null : classStartAt(c.target_at, item.start_secs);
  const backup = m.backup === null ? null : shown(m.backup.option, m.forecast.backup);
  return {
    bus: shown(m.primary, m.forecast.primary),
    // A backup that no longer works is not offered, as in the push (monitor.ts usableBackup).
    backup:
      m.backup === null || backup === null || isProblem(backup)
        ? null
        : { bus: backup, minutesLate: minutesLateFor(backup, classStart, m.backup.minutes_late) },
  };
}

/** The plan's `safe` bus, leaving earlier by any walking time added for the weather. */
function earlierBus(c: Commute, status: CommuteStatus, now: number): ShownBus | null {
  if (c.often_late !== true || c.safe === null || status !== 'upcoming') return null;
  const bus = scheduledBus(c.safe);
  const extraMs = (c.weather?.extra_min ?? 0) * 60_000;
  const leaveAt = new Date(Date.parse(bus.leaveAt) - extraMs).toISOString();
  return passed(leaveAt, now) ? null : { ...bus, leaveAt };
}

const isProblem = (b: ShownBus) => b.live.kind !== 'live' && b.live.kind !== 'scheduled';

export function viewCommute(
  c: Commute,
  items: readonly ScheduleItem[] | undefined,
  now: number,
): CommuteView {
  const item = items?.find((i) => i.id === c.item_id) ?? null;
  const buses = c.kind === 'return' ? returnBuses(c, now) : [];
  const first = buses[0];
  const { bus, backup } =
    c.kind === 'return'
      ? { bus: first === undefined ? null : scheduledBus(first), backup: null }
      : outboundBuses(c, item);
  const status = statusOf(c, buses, bus, now);
  const feed = c.monitor?.forecast.realtime_as_of;
  return {
    id: c.id,
    kind: c.kind,
    status,
    item,
    targetAt: c.target_at,
    bus: status === 'upcoming' ? bus : null,
    backup,
    feed: feed === undefined ? null : feed === null ? 'not_live' : 'live',
    walkInsteadMinutes: c.walk_instead_minutes,
    positionWalkMin: c.kind === 'outbound' ? (c.position_walk_min ?? null) : null,
    weather: c.kind === 'outbound' ? (c.weather ?? null) : null,
    earlierBus: earlierBus(c, status, now),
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

/**
 * Why Today has no trips when the academic calendar is the cause (§2.4 item 9): "No classes
 * today: reading week". `date` is the plan's service date (GET /v1/today `date`, already in
 * America/Toronto). Null unless a class meets on that date by its own dates and weekdays and
 * the calendar drops it, with the same rules the planner uses (packages/campus class-days.ts),
 * so a day with no classes anyway keeps the usual empty state.
 */
export function calendarReason(
  calendar: AcademicCalendar,
  date: string,
  items: readonly ScheduleItem[] | undefined,
): string | null {
  const day = calendarDay(calendar, Temporal.PlainDate.from(date));
  if (day.status !== 'no_classes' || items === undefined) return null;
  if (!items.some((i) => occursOn(i, date) && !keptOn(day, i.kind))) return null;
  const t = strings.today.empty.calendar;
  switch (day.reason) {
    case 'no_class_day':
      return fill(t.noClassDay, { name: day.name });
    case 'reading_week':
      return t.readingWeek;
    case 'exam_period':
      return fill(t.examPeriod, { name: day.name });
    case 'between_terms':
      return t.betweenTerms;
  }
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
export function backupText(backup: { bus: ShownBus; minutesLate: number }): string {
  const time = formatClock(backup.bus.departsAt);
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

/** "Leave time includes +2 min walking for snow"; null without a weather buffer. */
export function weatherText(w: TodayWeather | null): string | null {
  if (w === null) return null;
  return fill(strings.today.weather, {
    minutes: w.extra_min,
    precip: strings.today.precip[w.precip],
  });
}

/**
 * "You're about 6 min from your stop", from the position the phone sent. Whole minutes,
 * rounded up so the walk never sounds shorter than it is; under half a minute
 * reads as being at the stop. Null when there is nothing to say.
 */
export function positionWalkText(minutes: number | null): string | null {
  if (minutes === null || !Number.isFinite(minutes) || minutes < 0) return null;
  if (minutes < 0.5) return strings.today.positionAtStop;
  return fill(strings.today.positionWalk, { minutes: Math.ceil(minutes) });
}
