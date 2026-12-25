// "Next class from here" (founder decision 2026-12-08): the bus to one class today, from where
// the student is now, for a class that is not the first of its campus block (§5.2 assumes the
// student stays on campus between those). Pure: timetable, origins and live data in, choice out.
//
// The same search and rules as the daily plan (§5.2 steps 4–6), with two differences because the
// student is asking now: only buses they can still catch count (the monitor's `viable`), and
// the choice is made on the live forecast's times, as the monitor would. When nothing arrives by
// the target, the soonest arrival before the class ends is offered with how late it is.

import { serviceDayOrigin, serviceTimeToInstant } from '@busward/shared';
import { chooseOutbound, earliest } from './choose.ts';
import { forecast, viable, type Forecast } from './forecast.ts';
import type { LatLon } from './geo.ts';
import type { LiveIndex } from './live.ts';
import { localTimeToPlanSecs, planned, walkHint, type PlannedOption } from './plan.ts';
import { searchOptions, type Option, type StopWalk } from './search.ts';
import type { Timetable } from './timetable.ts';

/** A bus timetabled this long before now may still be on its way (LTC delays reach ~100 min). */
export const LOOKBACK_SECS = 2 * 3600;

export interface NextTripInput {
  /** Where the student can board: stops near them with the walk to each, or their home stops. */
  readonly origins: readonly StopWalk[];
  /** The class building's candidate stops with walk minutes (§4.5). */
  readonly campus: readonly StopWalk[];
  /** The building's position for the walk hint; undefined gives no hint. */
  readonly building: LatLon | undefined;
  /** The class's local start and end on the timetable's date (Toronto seconds of day). */
  readonly startSecs: number;
  readonly endSecs: number;
  /** §5.1 arrive_buffer_min. */
  readonly arriveBufferMin: number;
  readonly now: Temporal.Instant;
  /** Live predictions; NO_LIVE when the feed is stale or missing (§5.5). */
  readonly live: LiveIndex;
}

export interface NextTripChoice {
  readonly option: PlannedOption;
  /** The option's times now: live when `forecast.live`, else the timetable's. */
  readonly forecast: Forecast;
  /** Minutes after the class start the student reaches the building, rounded up; 0 if on time. */
  readonly minutesLate: number;
}

export type NextTrip = {
  readonly classStartAt: Temporal.Instant;
  /** Class start − arrive buffer. */
  readonly targetAt: Temporal.Instant;
} & (
  | {
      readonly status: 'PLANNED';
      readonly primary: NextTripChoice;
      readonly backup: NextTripChoice | null;
      readonly walkInstead: { readonly minutes: number } | null;
    }
  | { readonly status: 'NO_ROUTE' }
);

interface Candidate {
  readonly scheduled: Option;
  readonly planned: PlannedOption;
  readonly forecast: Forecast;
}

const firstTrip = (o: Option) => o.legs[0].tripId;

/** Nothing arrives by the target: the soonest arrival, and the next bus after it. */
function lateChoice(options: readonly Option[]): { primary: Option; backup: Option | null } | null {
  const primary = earliest(options);
  if (primary === null) return null;
  const backup = earliest(
    options.filter((o) => o.leaveSecs > primary.leaveSecs && firstTrip(o) !== firstTrip(primary)),
  );
  return { primary, backup };
}

export function planNextTrip(tt: Timetable, input: NextTripInput): NextTrip {
  const origin = serviceDayOrigin(tt.date);
  const rel = (i: Temporal.Instant) => i.since(origin).total('seconds');
  const startSecs = localTimeToPlanSecs(tt.date, input.startSecs);
  const endSecs = localTimeToPlanSecs(tt.date, input.endSecs);
  const targetSecs = startSecs - input.arriveBufferMin * 60;
  const nowSecs = rel(input.now);
  const base = {
    classStartAt: serviceTimeToInstant(tt.date, startSecs),
    targetAt: serviceTimeToInstant(tt.date, targetSecs),
  };

  // Each option still catchable, as a copy carrying its forecast times, so the §5.2 choice
  // (which works on option seconds) is made on what will happen, not on the timetable.
  const candidates = new Map<Option, Candidate>();
  for (const o of searchOptions(tt, input.origins, input.campus)) {
    if (o.leaveSecs < nowSecs - LOOKBACK_SECS || o.leaveSecs > endSecs) continue;
    const p = planned(tt.date, o);
    const f = forecast(p, input.live);
    if (!viable(f, input.now)) continue;
    const adjusted: Option = {
      ...o,
      leaveSecs: rel(f.leaveAt),
      doorArrivalSecs: rel(f.doorArrivalAt),
    };
    // Arriving after the class has ended is no way to get to it.
    if (adjusted.doorArrivalSecs >= endSecs) continue;
    candidates.set(adjusted, { scheduled: o, planned: p, forecast: f });
  }
  const options = [...candidates.keys()];
  const choice = chooseOutbound(options, targetSecs, startSecs);
  const picked =
    choice === null
      ? lateChoice(options)
      : { primary: choice.primary, backup: choice.backup?.option ?? null };
  if (picked === null) return { ...base, status: 'NO_ROUTE' };

  const shown = (o: Option): NextTripChoice & { scheduled: Option } => {
    const c = candidates.get(o);
    // Every option chosen above came from `candidates`.
    if (c === undefined) throw new Error('planNextTrip: chose an option it did not offer');
    return {
      scheduled: c.scheduled,
      option: c.planned,
      forecast: c.forecast,
      minutesLate: Math.max(0, Math.ceil((o.doorArrivalSecs - startSecs) / 60)),
    };
  };
  const { scheduled, ...primary } = shown(picked.primary);
  const backup = picked.backup === null ? null : shown(picked.backup);
  return {
    ...base,
    status: 'PLANNED',
    primary,
    backup:
      backup === null
        ? null
        : { option: backup.option, forecast: backup.forecast, minutesLate: backup.minutesLate },
    walkInstead: walkHint(tt, scheduled, input.building),
  };
}
