import type { AcademicCalendar } from '@bustle/campus/calendar';
import { calendarDay, keptOn } from '@bustle/campus/class-days';
import { distanceM, walkMinutes, type LatLon } from '@bustle/gtfs/geo';
import {
  inNextTripWindow,
  nextTripWindow,
  type NextTripChoice,
  type NextTripResponse,
  type ScheduleItem,
  type Skip,
} from '@bustle/shared';
import { campusBlocks, occursOn, skipFor } from '../schedule/week';
import { forecastBus, type ShownBus } from './live';

// "Next class from here" (founder decision 2026-12-08). The daily plan assumes a student stays
// on campus between the classes of one campus block (§5.2), so only the block's first class gets
// a bus. Before a later class in the block, Today offers the bus to it from where the student is
// (location already granted) or from home ("I'm not on campus"). Pure: tested without rendering.
// Coordinates never leave this module's callers' local scope: only stop ids and walk minutes are
// sent (stops/near.ts), and nothing here keeps a position.

/**
 * Within this walk of the class building the student is treated as already there and nothing
 * is offered: §4.5's building stops reach 600 m, a 10 min walk (600 × 1.3 ÷ 80 = 9.75), so a
 * bus could not drop them meaningfully closer.
 */
export const ALREADY_THERE_WALK_MIN = 10;

/** §5.2 step 6, as packages/gtfs/src/plan.ts WALK_HINT_MARGIN_SECS (a test keeps them equal). */
export const WALK_HINT_MARGIN_MIN = 5;

/**
 * The class to offer a bus to now, or null: the next class today that has not started, if it is
 * not the first of its campus block (that one has its own commute on Today) and now is inside
 * its window (NEXT_TRIP_WINDOW_MIN before its start, until its start). Today's classes follow
 * the planner's rules: meeting dates, the academic calendar, skips and a pause.
 * `commuteItemIds`: items that already have an outbound commute on Today (the server's view of
 * which class starts a block, e.g. after the block's earlier class was skipped).
 */
export function laterClassNow(args: {
  items: readonly ScheduleItem[] | undefined;
  skips: readonly Skip[] | undefined;
  homeGapMin: number | undefined;
  pausedUntil: string | null | undefined;
  calendar: AcademicCalendar;
  /** Toronto service date (GET /v1/today `date`). */
  date: string;
  commuteItemIds: ReadonlySet<string>;
  now: number;
}): ScheduleItem | null {
  const { items, skips, homeGapMin, date } = args;
  if (items === undefined || skips === undefined || homeGapMin === undefined) return null;
  if (args.pausedUntil !== null && args.pausedUntil !== undefined && date < args.pausedUntil) {
    return null;
  }
  const plainDate = Temporal.PlainDate.from(date);
  const day = calendarDay(args.calendar, plainDate);
  const today = items.filter(
    (i) => occursOn(i, date) && keptOn(day, i.kind) && skipFor(skips, i.id, date) === null,
  );
  const now = Temporal.Instant.fromEpochMilliseconds(args.now);
  const startOf = (i: ScheduleItem) => nextTripWindow(plainDate, i.start_secs);
  const next = today
    .filter((i) => Temporal.Instant.compare(startOf(i).closesAt, now) > 0)
    .sort((a, b) => a.start_secs - b.start_secs)[0];
  if (next === undefined || args.commuteItemIds.has(next.id)) return null;
  const block = campusBlocks(today, homeGapMin).find((b) => b.items.includes(next));
  const first = block?.items.reduce((a, b) => (b.start_secs < a.start_secs ? b : a));
  if (first === undefined || first.id === next.id) return null;
  return inNextTripWindow(startOf(next), now) ? next : null;
}

/** Walking minutes from a position to the building (§4.5 estimate). */
export function walkToBuilding(here: LatLon, building: LatLon): number {
  return walkMinutes(distanceM(here, building));
}

export function alreadyThere(walkMin: number): boolean {
  return walkMin <= ALREADY_THERE_WALK_MIN;
}

/** Where the trip was planned from. */
export type NextTripFrom = 'nearby' | 'home';

export interface NextTripView {
  readonly from: NextTripFrom;
  /** Null when no bus gets there before the class ends. */
  readonly bus: ShownBus | null;
  readonly minutesLate: number;
  readonly backup: { readonly bus: ShownBus; readonly minutesLate: number } | null;
  /** "Or walk: N min" (§5.2 step 6), or null. */
  readonly walkMinutes: number | null;
  /** Whether the feed was live when the answer was made; never claims live otherwise (§5.5). */
  readonly feed: 'live' | 'not_live';
}

const shownOf = (c: NextTripChoice) => forecastBus(c.option, c.forecast);

/**
 * What the card shows from the server's answer. With a position, the walk-instead hint is
 * worked out on the phone from the walk straight to the building (`walkFromHere`), with the same
 * rule as the server's (§5.2 step 6: within 5 min of the bus door to door); without one, the
 * server's hint from the boarding stop is used.
 */
export function nextTripView(
  r: NextTripResponse,
  from: NextTripFrom,
  walkFromHere: number | null,
): NextTripView {
  const bus = r.primary === null ? null : shownOf(r.primary);
  let walk = r.walk_instead_minutes;
  if (walkFromHere !== null) {
    const busMin =
      bus === null ? null : (Date.parse(bus.doorArrivalAt) - Date.parse(bus.leaveAt)) / 60_000;
    walk = busMin === null || walkFromHere <= busMin + WALK_HINT_MARGIN_MIN ? walkFromHere : null;
  }
  return {
    from,
    bus,
    minutesLate: r.primary?.minutes_late ?? 0,
    backup:
      r.backup === null ? null : { bus: shownOf(r.backup), minutesLate: r.backup.minutes_late },
    walkMinutes: walk,
    feed: r.realtime_as_of === null ? 'not_live' : 'live',
  };
}
