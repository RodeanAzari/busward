import type { AcademicCalendar } from '@busward/campus/calendar';
import { calendarDay, keptOn } from '@busward/campus/class-days';
import { distanceM, walkMinutes, type LatLon } from '@busward/gtfs/geo';
import {
  inNextTripWindow,
  localTimeToInstant,
  nextTripWindow,
  type NextTripChoice,
  type NextTripResponse,
  type ScheduleItem,
  type Skip,
} from '@busward/shared';
import { campusBlocks, occursOn, skipFor } from '../schedule/week';
import { forecastBus, type ShownBus } from './live';

// "Next class from here" (founder decisions 2026-12-08, 2026-12-09). The daily plan assumes a
// student stays on campus between the classes of one campus block (§5.2), so only the block's
// first class gets a bus. Once the block has begun, Today offers the bus to its next class from
// where the student is (location already granted) or from home ("I'm not on campus"), and hides
// the trip home while they are away. After the block's last class has started, a student found
// away from campus has the trip home skipped. Pure: tested without rendering.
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

/** What the planner reads to know today's classes (§5.2 step 1). */
export interface DayArgs {
  items: readonly ScheduleItem[] | undefined;
  skips: readonly Skip[] | undefined;
  homeGapMin: number | undefined;
  pausedUntil: string | null | undefined;
  calendar: AcademicCalendar;
  /** Toronto service date (GET /v1/today `date`). */
  date: string;
}

/**
 * Today's campus blocks with the planner's rules (meeting dates, the academic calendar, skips
 * and a pause), or null until the schedule, skips and settings have loaded.
 */
function blocksToday(args: DayArgs) {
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
  return { plainDate, today, blocks: campusBlocks(today, homeGapMin) };
}

/**
 * The class to offer a bus to now, or null: the next class today that has not started, if it is
 * not the first of its campus block (that one has its own commute on Today) and now is inside
 * its window (from the start of the block's first class until its own start).
 * `commuteItemIds`: items that already have an outbound commute on Today (the server's view of
 * which class starts a block, e.g. after the block's earlier class was skipped).
 */
export function laterClassNow(
  args: DayArgs & { commuteItemIds: ReadonlySet<string>; now: number },
): ScheduleItem | null {
  const day = blocksToday(args);
  if (day === null) return null;
  const now = Temporal.Instant.fromEpochMilliseconds(args.now);
  const startOf = (i: ScheduleItem) => localTimeToInstant(day.plainDate, i.start_secs);
  const next = day.today
    .filter((i) => Temporal.Instant.compare(startOf(i), now) > 0)
    .sort((a, b) => a.start_secs - b.start_secs)[0];
  if (next === undefined || args.commuteItemIds.has(next.id)) return null;
  const block = day.blocks.find((b) => b.items.includes(next));
  const first = block?.items.reduce((a, b) => (b.start_secs < a.start_secs ? b : a));
  if (first === undefined || first.id === next.id) return null;
  const window = nextTripWindow(day.plainDate, first.start_secs, next.start_secs);
  return inNextTripWindow(window, now) ? next : null;
}

/**
 * The trip home to skip for a student found away from campus, or null (founder decision
 * 2026-12-09): only a trip home that can still be skipped, and only once every class of its
 * block has started, so a student who is away but may still go in keeps their alert.
 */
export function returnToSkipWhenAway(
  args: DayArgs & {
    commute: {
      readonly id: string;
      readonly kind: 'outbound' | 'return';
      readonly item: ScheduleItem | null;
      readonly canSkip: boolean;
    } | null;
    now: number;
  },
): string | null {
  const { commute } = args;
  if (commute === null || commute.kind !== 'return' || !commute.canSkip) return null;
  const day = blocksToday(args);
  const item = commute.item;
  if (day === null || item === null) return null;
  const block = day.blocks.find((b) => b.items.some((i) => i.id === item.id));
  if (block === undefined) return null;
  const now = Temporal.Instant.fromEpochMilliseconds(args.now);
  const started = block.items.every(
    (i) => Temporal.Instant.compare(localTimeToInstant(day.plainDate, i.start_secs), now) <= 0,
  );
  return started ? commute.id : null;
}

/** Walking minutes from a position to the building (§4.5 estimate). */
export function walkToBuilding(here: LatLon, building: LatLon): number {
  return walkMinutes(distanceM(here, building));
}

export function alreadyThere(walkMin: number): boolean {
  return walkMin <= ALREADY_THERE_WALK_MIN;
}

/**
 * Away from campus: farther than the "already there" walk from every campus building. False
 * without a building list, so a missing list never counts as away.
 */
export function awayFromCampus(here: LatLon, campus: readonly LatLon[]): boolean {
  return campus.length > 0 && campus.every((b) => !alreadyThere(walkToBuilding(here, b)));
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
