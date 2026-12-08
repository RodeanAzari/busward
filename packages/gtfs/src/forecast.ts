// Forecast of one planned option on the live feed (CLAUDE.md §5.3, §5.5): predicted departure,
// leave time and door arrival, and whether the option still works. Pure; used by the monitor.

import { expectedDeparture, type LiveIndex } from './live.ts';
import { MIN_TRANSFER_SECS } from './search.ts';

/** §5.3: leave_at = predicted departure − walk − this margin. */
export const LEAVE_MARGIN_SECS = 60;

export interface WatchLeg {
  readonly tripId: string;
  readonly routeId: string;
  readonly serviceDate: Temporal.PlainDate;
  readonly fromStopId: string;
  readonly toStopId: string;
  readonly fromSeq: number;
  readonly toSeq: number;
  /** Scheduled. */
  readonly departAt: Temporal.Instant;
  readonly arriveAt: Temporal.Instant;
}
/** The parts of a planned option the monitor needs (a PlannedOption fits). */
export interface WatchOption {
  readonly legs: readonly WatchLeg[];
  readonly from: { readonly stopId: string; readonly walkMin: number };
  readonly to: { readonly stopId: string; readonly walkMin: number };
}
export interface Watch {
  readonly primary: WatchOption;
  readonly backup: WatchOption | null;
  readonly classStartAt: Temporal.Instant;
}

export type BrokenReason = 'canceled' | 'skipped' | 'transfer' | 'passed';

export interface Forecast {
  readonly option: WatchOption;
  /** First bus at the home stop: live when `live`, else scheduled. */
  readonly departAt: Temporal.Instant;
  readonly leaveAt: Temporal.Instant;
  readonly doorArrivalAt: Temporal.Instant;
  /** First departure minus its scheduled time. */
  readonly delaySecs: number;
  /** True only when the first departure comes from a live prediction (§5.5). */
  readonly live: boolean;
  /** Why this option no longer works, and on which leg; null when it does. */
  readonly broken: { readonly reason: BrokenReason; readonly leg: number } | null;
}

export const secs = (a: Temporal.Instant, b: Temporal.Instant) => a.since(b).total('seconds');
export const firstTrip = (o: WatchOption) => o.legs[0]?.tripId ?? '';

/** §5.3: predicted times for an option, and whether it still works. */
export function forecast(option: WatchOption, live: LiveIndex): Forecast {
  const first = option.legs[0];
  if (first === undefined) throw new Error('forecast: an option needs at least one leg');
  let broken: Forecast['broken'] = null;
  let isLive = false;
  let departAt = first.departAt;
  let prevArrive: Temporal.Instant | null = null;
  let lastArrive = first.arriveAt;

  for (const [i, leg] of option.legs.entries()) {
    const dep = live.at(leg.tripId, leg.serviceDate, leg.fromSeq, leg.fromStopId);
    let depAt = leg.departAt;
    if (dep.kind === 'predicted') {
      depAt = expectedDeparture(
        { time: dep.departAt, scheduled: dep.departScheduledAt },
        leg.departAt,
      );
      if (i === 0) isLive = true;
    } else if (dep.kind === 'canceled' || dep.kind === 'skipped') {
      broken ??= { reason: dep.kind, leg: i };
    } else if (dep.kind === 'passed') {
      broken ??= { reason: i === 0 ? 'passed' : 'transfer', leg: i };
    }
    if (prevArrive !== null && secs(depAt, prevArrive) < MIN_TRANSFER_SECS) {
      broken ??= { reason: 'transfer', leg: i };
    }

    const arr = live.at(leg.tripId, leg.serviceDate, leg.toSeq, leg.toStopId);
    if (arr.kind === 'skipped') broken ??= { reason: 'skipped', leg: i };
    // No prediction for the alighting stop: carry the boarding stop's delay forward.
    const arrAt =
      arr.kind === 'predicted'
        ? arr.arriveAt
        : leg.arriveAt.add({ seconds: secs(depAt, leg.departAt) });

    if (i === 0) departAt = depAt;
    prevArrive = arrAt;
    lastArrive = arrAt;
  }

  return {
    option,
    departAt,
    leaveAt: departAt.subtract({ seconds: option.from.walkMin * 60 + LEAVE_MARGIN_SECS }),
    doorArrivalAt: lastArrive.add({ seconds: option.to.walkMin * 60 }),
    delaySecs: Math.round(secs(departAt, first.departAt)),
    live: isLive,
    broken,
  };
}
/** Can the student still make this option? (Not broken, and not too late to walk to it.) */
export const viable = (f: Forecast, now: Temporal.Instant) =>
  f.broken === null && secs(now, f.leaveAt) <= LEAVE_MARGIN_SECS;
