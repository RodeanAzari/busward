// Where the student's bus is (CLAUDE.md §2.4 F3, Phase 2 map; §7.2 GET /v1/plans/:id/vehicle).
// Pure: feeds and a leg in, a live position or the reason there is none out. Never a position
// made up from the timetable (§5.5: never present a scheduled time as live).
//
// Matched on trip_id + service date (§4.2). Vehicle Positions carry the calendar date as
// `start_date` after midnight while Trip Updates carry the service date (rt-vehicles.ts), so a
// vehicle's service date is the date Trip Updates list that trip under: its own date if listed
// there, else the day before if that is listed, else its own date.
//
// Before its trip starts, the bus is usually still finishing the trip before it in its block,
// and no Vehicle Position names our trip. LTC's Trip Updates name the bus for our trip
// (`trip_update.vehicle.id`, the same id as in Vehicle Positions), so that bus is found by id and
// shown as finishing its previous trip (DECISIONS 2026-12-08, "Where's my bus"). Measured on every
// committed fixture (2026-11-24 to 2026-12-02): every named bus carried an id, and in all 1,004
// trip-snapshots (2026-11-30 onwards, where the zip matches) where the named bus was on another
// trip, that trip was earlier in the same static block. Only that case is shown: the bus's trip
// must be in our trip's block and start before ours, so a bus that has moved on (or was
// reassigned) is never shown as ours.

import type { TripUpdatesFeed } from './rt.ts';
import type { RtVehicle, VehiclePositionsFeed } from './rt-vehicles.ts';
import type { DayTrip, Timetable } from './timetable.ts';

/** §4.1: a feed, or a bus's own position, older than this is stale. */
export const STALE_AFTER_SECS = 120;

/** A ride on one trip, as the planner stores it (search.ts Leg). */
export interface LegRef {
  readonly tripId: string;
  readonly serviceDate: Temporal.PlainDate;
  readonly fromStopId: string;
  readonly fromSeq: number;
  readonly toSeq: number;
}

export type NoVehicleReason =
  /** This server has no Vehicle Positions feed. */
  | 'feed_unavailable'
  /** The latest feed is older than 120 s. */
  | 'feed_stale'
  /** LTC cancelled the trip. */
  | 'canceled'
  /** No bus in the feed is running this trip on this service date (not started, or done). */
  | 'not_tracked'
  /** The bus's own position is older than 120 s. */
  | 'position_stale';

export type LegVehicle =
  | {
      readonly kind: 'live';
      /**
       * `this_trip`: the bus is running our trip. `previous_trip`: the bus LTC named for our trip
       * is still finishing the trip before it in its block.
       */
      readonly onTrip: 'this_trip' | 'previous_trip';
      readonly lat: number;
      readonly lon: number;
      readonly bearing: number | null;
      /** When the position was measured (the feed's time if the entity has none). */
      readonly recordedAt: Temporal.Instant;
      readonly ageSecs: number;
    }
  | { readonly kind: 'none'; readonly reason: NoVehicleReason };

export interface Feeds {
  readonly tripUpdates: TripUpdatesFeed | null;
  readonly vehicles: VehiclePositionsFeed | null;
}

const ageSecs = (now: Temporal.Instant, at: Temporal.Instant): number =>
  Math.max(0, Math.floor(now.since(at).total('seconds')));

/** The service date of a vehicle's trip, using the dates Trip Updates list it under. */
function serviceDateOf(v: RtVehicle, listed: ReadonlySet<string>): Temporal.PlainDate {
  if (listed.has(`${v.tripId}|${v.startDate.toString()}`)) return v.startDate;
  const before = v.startDate.subtract({ days: 1 });
  return listed.has(`${v.tripId}|${before.toString()}`) ? before : v.startDate;
}

const startSecs = (t: DayTrip): number =>
  (t.stopTimes[0]?.departureSecs ?? Number.POSITIVE_INFINITY) + t.offsetSecs;

const findTrip = (tt: Timetable, tripId: string, date: Temporal.PlainDate): DayTrip | undefined =>
  tt.trips.find((t) => t.trip.tripId === tripId && t.serviceDate.equals(date));

/** `before` runs earlier in the same static block as `ours`. */
function earlierInBlock(
  tt: Timetable,
  ours: { tripId: string; date: Temporal.PlainDate },
  before: { tripId: string; date: Temporal.PlainDate },
): boolean {
  const a = findTrip(tt, ours.tripId, ours.date);
  const b = findTrip(tt, before.tripId, before.date);
  if (a === undefined || b === undefined || a.trip.blockId === null) return false;
  return a.trip.blockId === b.trip.blockId && startSecs(b) < startSecs(a);
}

/**
 * The live position of the bus running `leg`, or why there is none. A bus on our trip comes
 * first; otherwise the bus Trip Updates name for our trip, if it is finishing the trip before
 * ours in the same block (`tt`, the timetable for the leg's date; null: not checked, not shown).
 */
export function vehicleForLeg(
  leg: LegRef,
  feeds: Feeds,
  now: Temporal.Instant,
  tt: Timetable | null,
): LegVehicle {
  const vp = feeds.vehicles;
  if (vp === null) return { kind: 'none', reason: 'feed_unavailable' };
  if (ageSecs(now, vp.timestamp) > STALE_AFTER_SECS) return { kind: 'none', reason: 'feed_stale' };

  // Trip Updates only count while fresh, as everywhere else (§5.5).
  const tu =
    feeds.tripUpdates !== null && ageSecs(now, feeds.tripUpdates.timestamp) <= STALE_AFTER_SECS
      ? feeds.tripUpdates
      : null;
  const listed = new Set<string>();
  let namedId: string | null = null;
  for (const t of tu?.trips ?? []) {
    const key = `${t.tripId}|${t.startDate.toString()}`;
    // LTC sends an added trip twice; the first entity wins, as in live.ts.
    if (listed.has(key)) continue;
    listed.add(key);
    if (t.tripId !== leg.tripId || !t.startDate.equals(leg.serviceDate)) continue;
    if (t.relationship === 'CANCELED') return { kind: 'none', reason: 'canceled' };
    namedId = t.vehicleId ?? null;
  }

  const onOurs = vp.vehicles.find(
    (x) => x.tripId === leg.tripId && serviceDateOf(x, listed).equals(leg.serviceDate),
  );
  const named =
    onOurs !== undefined || namedId === null || tt === null
      ? undefined
      : vp.vehicles.find(
          (x) =>
            x.vehicleId === namedId &&
            earlierInBlock(
              tt,
              { tripId: leg.tripId, date: leg.serviceDate },
              { tripId: x.tripId, date: serviceDateOf(x, listed) },
            ),
        );
  const v = onOurs ?? named;
  if (v === undefined) return { kind: 'none', reason: 'not_tracked' };
  const recordedAt = v.timestamp ?? vp.timestamp;
  const age = ageSecs(now, recordedAt);
  if (age > STALE_AFTER_SECS) return { kind: 'none', reason: 'position_stale' };
  return {
    kind: 'live',
    onTrip: onOurs !== undefined ? 'this_trip' : 'previous_trip',
    lat: v.lat,
    lon: v.lon,
    bearing: v.bearing,
    recordedAt,
    ageSecs: age,
  };
}

export interface PathPoint {
  readonly stopId: string;
  readonly lat: number;
  readonly lon: number;
}

/**
 * The stops the leg's trip calls at from the boarding stop to the alighting stop, in order,
 * as the line to draw. Stop positions, not the street path (the street path is the GTFS shape,
 * cut in apps/server/src/api/leg-shape.ts). Null when the timetable does not have that trip on that service date (another feed
 * version).
 */
export function legPath(tt: Timetable, leg: LegRef): PathPoint[] | null {
  const visit = (tt.visits.get(leg.fromStopId) ?? []).find(
    (v) => v.trip.trip.tripId === leg.tripId && v.trip.serviceDate.equals(leg.serviceDate),
  );
  if (visit === undefined) return null;
  const out: PathPoint[] = [];
  for (const st of visit.trip.stopTimes) {
    if (st.stopSequence < leg.fromSeq || st.stopSequence > leg.toSeq) continue;
    const stop = tt.index.stops.get(st.stopId);
    if (stop !== undefined) out.push({ stopId: stop.stopId, lat: stop.lat, lon: stop.lon });
  }
  return out;
}
