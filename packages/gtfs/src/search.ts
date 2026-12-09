// Direct and one-transfer trip search between two stops (CLAUDE.md §5.2 step 4).

import { distanceM } from './geo.ts';
import { canAlight, canBoard, type StopVisit, type Timetable } from './timetable.ts';

/** A stop and the minutes to walk between it and the place (home or building). */
export interface StopWalk {
  readonly stopId: string;
  readonly walkMin: number;
}

/** One bus ride. */
export interface Leg {
  readonly tripId: string;
  readonly routeId: string;
  /** With tripId, the key for matching real-time data (§4.2). */
  readonly serviceDate: Temporal.PlainDate;
  readonly fromStopId: string;
  readonly toStopId: string;
  readonly fromSeq: number;
  readonly toSeq: number;
  /** GTFS seconds on serviceDate. */
  readonly departGtfsSecs: number;
  readonly arriveGtfsSecs: number;
  /** Seconds after the plan date's service-day origin. */
  readonly departSecs: number;
  readonly arriveSecs: number;
}

export interface Option {
  readonly kind: 'direct' | 'transfer';
  readonly legs: readonly [Leg] | readonly [Leg, Leg];
  readonly from: StopWalk;
  readonly to: StopWalk;
  /** Latest time to leave the starting place: first departure − from.walkMin. */
  readonly leaveSecs: number;
  /** Arrival at the destination place: last arrival + to.walkMin. */
  readonly doorArrivalSecs: number;
}

/** §5.2: transfer at the same stop or one within 150 m, with at least 4 minutes. */
export const TRANSFER_MAX_M = 150;
export const MIN_TRANSFER_SECS = 4 * 60;

function leg(board: StopVisit, alightIndex: number): Leg | null {
  const t = board.trip;
  const off = t.stopTimes[alightIndex];
  if (off === undefined) return null;
  return {
    tripId: t.trip.tripId,
    routeId: t.trip.routeId,
    serviceDate: t.serviceDate,
    fromStopId: board.stopTime.stopId,
    toStopId: off.stopId,
    fromSeq: board.stopTime.stopSequence,
    toSeq: off.stopSequence,
    departGtfsSecs: board.stopTime.departureSecs,
    arriveGtfsSecs: off.arrivalSecs,
    departSecs: board.departSecs,
    arriveSecs: off.arrivalSecs + t.offsetSecs,
  };
}

/** The first later call at `stopId` where alighting is allowed, or -1. */
function alightIndex(board: StopVisit, stopId: string): number {
  const sts = board.trip.stopTimes;
  for (let j = board.index + 1; j < sts.length; j++) {
    const st = sts[j];
    if (st?.stopId === stopId && canAlight(st)) return j;
  }
  return -1;
}

function option(legs: readonly [Leg] | readonly [Leg, Leg], from: StopWalk, to: StopWalk): Option {
  const first = legs[0];
  const last = legs[legs.length - 1] ?? first;
  return {
    kind: legs.length === 1 ? 'direct' : 'transfer',
    legs,
    from,
    to,
    leaveSecs: first.departSecs - from.walkMin * 60,
    doorArrivalSecs: last.arriveSecs + to.walkMin * 60,
  };
}

const boardings = (tt: Timetable, stopId: string) =>
  (tt.visits.get(stopId) ?? []).filter((v) => canBoard(v.stopTime));

/**
 * The ride on one named trip (as run on `serviceDate`) from `fromStopId` to `toStopId`, under
 * the same rules as the search: board where pickup is allowed, alight at a later call where
 * drop-off is allowed (a looping trip: the first such boarding). Null if the timetable does not
 * run the trip on that service date or the trip does not serve the pair in that order.
 */
export function legOnTrip(
  tt: Timetable,
  tripId: string,
  serviceDate: Temporal.PlainDate,
  fromStopId: string,
  toStopId: string,
): Leg | null {
  for (const v of boardings(tt, fromStopId)) {
    if (v.trip.trip.tripId !== tripId || !v.trip.serviceDate.equals(serviceDate)) continue;
    const j = alightIndex(v, toStopId);
    if (j >= 0) return leg(v, j);
  }
  return null;
}

/** One option per boarding at `from`: trips that later call at `to` and let riders off. */
export function directOptions(tt: Timetable, from: StopWalk, to: StopWalk): Option[] {
  const out: Option[] = [];
  for (const v of boardings(tt, from.stopId)) {
    const j = alightIndex(v, to.stopId);
    const l = j < 0 ? null : leg(v, j);
    if (l) out.push(option([l], from, to));
  }
  return out;
}

/** Second legs boarding at one stop on one route, sorted by departure. */
interface SecondLegs {
  legs: Leg[];
  /** bestFrom[k]: the earliest-arriving leg among legs[k..] (ties: later departure). */
  bestFrom: Leg[];
}

/** Every ride that ends at `to`, grouped by boarding stop, then route. */
function secondLegsTo(tt: Timetable, to: string): Map<string, Map<string, SecondLegs>> {
  const byStop = new Map<string, Map<string, SecondLegs>>();
  for (const v of tt.visits.get(to) ?? []) {
    if (!canAlight(v.stopTime)) continue;
    const sts = v.trip.stopTimes;
    // Boardings before this call and after the previous call at `to` (a looping trip).
    for (let i = v.index - 1; i >= 0; i--) {
      const st = sts[i];
      if (st === undefined || st.stopId === to) break;
      if (!canBoard(st)) continue;
      const board: StopVisit = {
        trip: v.trip,
        index: i,
        stopTime: st,
        arriveSecs: st.arrivalSecs + v.trip.offsetSecs,
        departSecs: st.departureSecs + v.trip.offsetSecs,
      };
      const l = leg(board, v.index);
      if (!l) continue;
      let routes = byStop.get(st.stopId);
      if (!routes) byStop.set(st.stopId, (routes = new Map<string, SecondLegs>()));
      const group = routes.get(l.routeId);
      if (group) group.legs.push(l);
      else routes.set(l.routeId, { legs: [l], bestFrom: [] });
    }
  }
  for (const routes of byStop.values()) {
    for (const g of routes.values()) {
      g.legs.sort((a, b) => a.departSecs - b.departSecs);
      g.bestFrom = new Array<Leg>(g.legs.length);
      let best: Leg | undefined;
      for (let k = g.legs.length - 1; k >= 0; k--) {
        const l = g.legs[k];
        if (l !== undefined && (best === undefined || l.arriveSecs < best.arriveSecs)) best = l;
        if (best !== undefined) g.bestFrom[k] = best;
      }
    }
  }
  return byStop;
}

/** Index of the first leg departing at or after `secs`. */
function firstAtOrAfter(legs: readonly Leg[], secs: number): number {
  let lo = 0;
  let hi = legs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((legs[mid]?.departSecs ?? Infinity) < secs) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

interface Candidate {
  first: Leg;
  second: Leg;
  walkM: number;
}

/** Earliest arrival; then the shorter walk between stops; then the longer connection. */
function better(a: Candidate, b: Candidate): boolean {
  if (a.second.arriveSecs !== b.second.arriveSecs) return a.second.arriveSecs < b.second.arriveSecs;
  if (a.walkM !== b.walkM) return a.walkM < b.walkM;
  return a.second.departSecs - a.first.arriveSecs > b.second.departSecs - b.first.arriveSecs;
}

/**
 * One-transfer options: for each boarding at `from`, the connection that arrives at `to`
 * earliest. The second bus is on a different route, boards at the alighting stop or one
 * within TRANSFER_MAX_M, and leaves at least MIN_TRANSFER_SECS after the first arrives.
 */
export function transferOptions(tt: Timetable, from: StopWalk, to: StopWalk): Option[] {
  const seconds = secondLegsTo(tt, to.stopId);
  const nearCache = new Map<string, { stopId: string; walkM: number }[]>();
  const near = (stopId: string) => {
    let list = nearCache.get(stopId);
    if (list) return list;
    list = [];
    const here = tt.index.stops.get(stopId);
    if (here) {
      for (const y of seconds.keys()) {
        const there = tt.index.stops.get(y);
        const walkM = there ? distanceM(here, there) : Infinity;
        if (walkM <= TRANSFER_MAX_M) list.push({ stopId: y, walkM });
      }
    }
    nearCache.set(stopId, list);
    return list;
  };

  const out: Option[] = [];
  for (const v of boardings(tt, from.stopId)) {
    let best: Candidate | null = null;
    const sts = v.trip.stopTimes;
    for (let k = v.index + 1; k < sts.length; k++) {
      const st = sts[k];
      if (st === undefined || st.stopId === to.stopId) break; // reaching `to` is a direct ride
      if (!canAlight(st)) continue;
      const first = leg(v, k);
      if (!first) continue;
      for (const y of near(st.stopId)) {
        for (const [routeId, g] of seconds.get(y.stopId) ?? []) {
          if (routeId === first.routeId) continue;
          const second = g.bestFrom[firstAtOrAfter(g.legs, first.arriveSecs + MIN_TRANSFER_SECS)];
          if (!second) continue;
          const c = { first, second, walkM: y.walkM };
          if (best === null || better(c, best)) best = c;
        }
      }
    }
    if (best) out.push(option([best.first, best.second], from, to));
  }
  return out;
}

/** All direct and one-transfer options between every pair of places' stops. */
export function searchOptions(
  tt: Timetable,
  froms: readonly StopWalk[],
  tos: readonly StopWalk[],
): Option[] {
  const out: Option[] = [];
  // A transfer whose connection is at one of the origin or destination stops is pointless:
  // the student could board or leave there directly, which is already a direct option and
  // needs no transfer. Without this, a "too early" direct trip could be replaced by riding on
  // between campus stops, and the trip home could start with a ride between two campus stops.
  const ends = new Set([...froms, ...tos].map((s) => s.stopId));
  const pointless = (o: Option) =>
    o.legs.slice(0, -1).some((l) => ends.has(l.toStopId)) ||
    o.legs.slice(1).some((l) => ends.has(l.fromStopId));
  for (const from of froms) {
    for (const to of tos) {
      out.push(...directOptions(tt, from, to));
      out.push(...transferOptions(tt, from, to).filter((o) => !pointless(o)));
    }
  }
  return out;
}
