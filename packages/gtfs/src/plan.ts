// One student's commutes for one date (CLAUDE.md §5.1–§5.2, §2.4 #6). Pure: data in, plan out.

import { serviceDayOrigin, serviceTimeToInstant, TRANSIT_TZ } from '@busward/shared';
import { chooseOutbound, chooseReturn, earliest } from './choose.ts';
import {
  campusBlocks,
  itemsOn,
  type AcademicCalendar,
  type DayOverrides,
  type ScheduleItem,
} from './day.ts';
import { distanceM, walkMinutes, type LatLon } from './geo.ts';
import { searchOptions, type Leg, type Option, type StopWalk } from './search.ts';
import type { Timetable } from './timetable.ts';

export interface PlanSettings {
  /** §5.1 arrive_buffer_min (default 10). */
  readonly arriveBufferMin: number;
  /** §5.1 home_gap_min (default 180). */
  readonly homeGapMin: number;
}

export interface PlanDayInput {
  readonly items: readonly ScheduleItem[];
  readonly calendar: AcademicCalendar;
  readonly overrides: DayOverrides;
  /** Up to 3 home stops, each with the student's walk minutes. */
  readonly homes: readonly StopWalk[];
  /** Candidate stops per building code with walk minutes (M2 `building_stops`). */
  readonly campusStops: ReadonlyMap<string, readonly StopWalk[]>;
  /** Building positions for the walk-instead hint; a missing building gets no hint. */
  readonly buildings: ReadonlyMap<string, LatLon>;
  readonly settings: PlanSettings;
}

export interface PlannedLeg extends Leg {
  readonly departAt: Temporal.Instant;
  readonly arriveAt: Temporal.Instant;
}
export interface PlannedOption extends Omit<Option, 'legs'> {
  readonly legs: readonly PlannedLeg[];
  readonly leaveAt: Temporal.Instant;
  readonly doorArrivalAt: Temporal.Instant;
}

export type OutboundPlan = {
  readonly kind: 'outbound';
  readonly itemId: string;
  /** Class start − arrive buffer. */
  readonly targetAt: Temporal.Instant;
} & (
  | {
      readonly status: 'PLANNED';
      readonly primary: PlannedOption;
      readonly backup: { readonly option: PlannedOption; readonly minutesLate: number } | null;
      readonly safe: PlannedOption | null;
      readonly walkInstead: { readonly minutes: number } | null;
    }
  | { readonly status: 'NO_ROUTE' }
);

export type ReturnPlan = {
  readonly kind: 'return';
  readonly itemId: string;
  /** When the last class of the block ends. */
  readonly readyAt: Temporal.Instant;
} & (
  | {
      readonly status: 'PLANNED';
      readonly next: readonly PlannedOption[];
      readonly lastBus: PlannedOption;
    }
  | { readonly status: 'NO_ROUTE' }
);

export type Commute = OutboundPlan | ReturnPlan;

export interface DayPlan {
  readonly date: Temporal.PlainDate;
  /** Per campus block: outbound for its first item, then return after its last. */
  readonly commutes: readonly Commute[];
}

/** §5.2 step 6: suggest walking if within this of the bus door to door. */
export const WALK_HINT_MARGIN_SECS = 5 * 60;
/** Default: on the way home, also alight at stops this close to a home stop (other direction). */
export const RETURN_STOP_RADIUS_M = 150;
/** Default: "tonight" ends at 04:00 local; later buses belong to the next day. */
export const NIGHT_ENDS_LOCAL_SECS = 4 * 3600;

/** Local wall-clock seconds (may exceed 24 h) on `date` → seconds after its service-day origin. */
export function localTimeToPlanSecs(date: Temporal.PlainDate, localSecs: number): number {
  const at = date
    .toPlainDateTime()
    .add({ seconds: localSecs })
    .toZonedDateTime(TRANSIT_TZ)
    .toInstant();
  return at.since(serviceDayOrigin(date)).total('seconds');
}

/** A search option with its times as instants on `date`. */
export function planned(date: Temporal.PlainDate, o: Option): PlannedOption {
  return {
    ...o,
    legs: o.legs.map((l) => ({
      ...l,
      departAt: serviceTimeToInstant(l.serviceDate, l.departGtfsSecs),
      arriveAt: serviceTimeToInstant(l.serviceDate, l.arriveGtfsSecs),
    })),
    leaveAt: serviceTimeToInstant(date, o.leaveSecs),
    doorArrivalAt: serviceTimeToInstant(date, o.doorArrivalSecs),
  };
}

/** Home stops plus every stop within RETURN_STOP_RADIUS_M, with the home stop's walk. */
function returnStops(tt: Timetable, homes: readonly StopWalk[]): StopWalk[] {
  const walk = new Map<string, number>();
  for (const h of homes) {
    const home = tt.index.stops.get(h.stopId);
    for (const s of tt.index.stops.values()) {
      const near =
        s.stopId === h.stopId || (home !== undefined && distanceM(home, s) <= RETURN_STOP_RADIUS_M);
      if (near) walk.set(s.stopId, Math.min(walk.get(s.stopId) ?? Infinity, h.walkMin));
    }
  }
  return [...walk].map(([stopId, walkMin]) => ({ stopId, walkMin }));
}

/** §5.2 step 6: "or walk: N min" when walking is within WALK_HINT_MARGIN_SECS of the bus. */
export function walkHint(
  tt: Timetable,
  primary: Option,
  building: LatLon | undefined,
): { minutes: number } | null {
  const stop = tt.index.stops.get(primary.from.stopId);
  if (!building || !stop) return null;
  const minutes = primary.from.walkMin + walkMinutes(distanceM(stop, building));
  const busSecs = primary.doorArrivalSecs - primary.leaveSecs;
  return minutes * 60 <= busSecs + WALK_HINT_MARGIN_SECS ? { minutes } : null;
}

function planOutbound(tt: Timetable, input: PlanDayInput, item: ScheduleItem): OutboundPlan {
  const startSecs = localTimeToPlanSecs(tt.date, item.startSecs);
  const targetSecs = startSecs - input.settings.arriveBufferMin * 60;
  const base = {
    kind: 'outbound',
    itemId: item.id,
    targetAt: serviceTimeToInstant(tt.date, targetSecs),
  } as const;
  const campus = input.campusStops.get(item.buildingCode) ?? [];
  const choice = chooseOutbound(searchOptions(tt, input.homes, campus), targetSecs, startSecs);
  if (choice === null) return { ...base, status: 'NO_ROUTE' };
  return {
    ...base,
    status: 'PLANNED',
    primary: planned(tt.date, choice.primary),
    backup: choice.backup && { ...choice.backup, option: planned(tt.date, choice.backup.option) },
    safe: choice.safe && planned(tt.date, choice.safe),
    walkInstead: walkHint(tt, choice.primary, input.buildings.get(item.buildingCode)),
  };
}

function planReturn(tt: Timetable, input: PlanDayInput, item: ScheduleItem): ReturnPlan {
  const readySecs = localTimeToPlanSecs(tt.date, item.endSecs);
  const base = {
    kind: 'return',
    itemId: item.id,
    readyAt: serviceTimeToInstant(tt.date, readySecs),
  } as const;
  // Tonight ends at the first NIGHT_ENDS_LOCAL_SECS after the class ends.
  const morning = localTimeToPlanSecs(tt.date, NIGHT_ENDS_LOCAL_SECS);
  const nightEnds =
    readySecs < morning ? morning : localTimeToPlanSecs(tt.date, NIGHT_ENDS_LOCAL_SECS + 86_400);
  const campus = input.campusStops.get(item.buildingCode) ?? [];
  const options = searchOptions(tt, campus, returnStops(tt, input.homes)).filter(
    (o) => o.leaveSecs < nightEnds,
  );
  const choice = chooseReturn(options, readySecs);
  if (choice === null) return { ...base, status: 'NO_ROUTE' };
  return {
    ...base,
    status: 'PLANNED',
    next: choice.next.map((o) => planned(tt.date, o)),
    lastBus: planned(tt.date, choice.lastBus),
  };
}

/**
 * §5.3 re-plan when a bus breaks or the student missed it: returns a finder for the option
 * arriving earliest among those leaving home at or after `after` whose first bus is not in
 * `exclude` (scheduled times; the monitor checks it against live data). The day's options
 * are searched once, on first use.
 */
export function alternativeFinder(
  tt: Timetable,
  homes: readonly StopWalk[],
  campus: readonly StopWalk[],
): (after: Temporal.Instant, exclude: ReadonlySet<string>) => PlannedOption | null {
  let options: Option[] | null = null;
  return (after, exclude) => {
    options ??= searchOptions(tt, homes, campus);
    const afterSecs = after.since(serviceDayOrigin(tt.date)).total('seconds');
    const best = earliest(
      options.filter((o) => o.leaveSecs >= afterSecs && !exclude.has(o.legs[0].tripId)),
    );
    return best && planned(tt.date, best);
  };
}

/**
 * §5.2 steps 1–7 for the timetable's date (build it once per date with `timetableOn` and
 * share it across students): the day's items (term, closures, skips, pause), campus
 * blocks, then an outbound plan for each block's first item and a return after its last.
 * When nothing can get there the result is NO_ROUTE, never an exception.
 *
 * `served` is the same timetable without the stops LTC says are skipped (skipped-stops.ts). Each
 * commute is planned on it first. If that leaves no route the ordinary plan stands: a detour can
 * end before the trip (DUNDWEL2 reopened during 2026-12-02), and only a planned commute is
 * monitored, so NO_ROUTE would silence the "No bus gets you there" alert (§5.2 step 7).
 */
export function planDay(tt: Timetable, input: PlanDayInput, served: Timetable = tt): DayPlan {
  const items = itemsOn(tt.date, input.items, input.calendar, input.overrides);
  const blocks = campusBlocks(items, input.settings.homeGapMin);
  if (blocks.length === 0) return { date: tt.date, commutes: [] };
  const preferServed = <C extends Commute>(plan: (on: Timetable) => C): C => {
    const c = plan(served);
    return c.status === 'NO_ROUTE' && served !== tt ? plan(tt) : c;
  };
  const commutes: Commute[] = [];
  for (const b of blocks) {
    commutes.push(
      preferServed((on) => planOutbound(on, input, b.first)),
      preferServed((on) => planReturn(on, input, b.last)),
    );
  }
  return { date: tt.date, commutes };
}
