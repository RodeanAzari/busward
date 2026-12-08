// Where the student's bus is (CLAUDE.md §2.4 F3, Phase 2 map; §7.2 GET /v1/plans/:id/vehicle).
// Pure: feeds and a leg in, a live position or the reason there is none out. Never a position
// made up from the timetable (§5.5: never present a scheduled time as live).
//
// Matched on trip_id + service date (§4.2). Vehicle Positions carry the calendar date as
// `start_date` after midnight while Trip Updates carry the service date (rt-vehicles.ts), so a
// vehicle's service date is the date Trip Updates list that trip under: its own date if listed
// there, else the day before if that is listed, else its own date.

import type { TripUpdatesFeed } from './rt.ts';
import type { RtVehicle, VehiclePositionsFeed } from './rt-vehicles.ts';
import type { Timetable } from './timetable.ts';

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

/** The live position of the bus running `leg`, or why there is none. */
export function vehicleForLeg(leg: LegRef, feeds: Feeds, now: Temporal.Instant): LegVehicle {
  const vp = feeds.vehicles;
  if (vp === null) return { kind: 'none', reason: 'feed_unavailable' };
  if (ageSecs(now, vp.timestamp) > STALE_AFTER_SECS) return { kind: 'none', reason: 'feed_stale' };

  // Trip Updates only count while fresh, as everywhere else (§5.5).
  const tu =
    feeds.tripUpdates !== null && ageSecs(now, feeds.tripUpdates.timestamp) <= STALE_AFTER_SECS
      ? feeds.tripUpdates
      : null;
  const listed = new Set<string>();
  for (const t of tu?.trips ?? []) {
    if (t.tripId !== leg.tripId) continue;
    const key = `${t.tripId}|${t.startDate.toString()}`;
    // LTC sends an added trip twice; the first entity wins, as in live.ts.
    if (listed.has(key)) continue;
    listed.add(key);
    if (t.startDate.equals(leg.serviceDate) && t.relationship === 'CANCELED') {
      return { kind: 'none', reason: 'canceled' };
    }
  }

  const v = vp.vehicles.find(
    (x) => x.tripId === leg.tripId && serviceDateOf(x, listed).equals(leg.serviceDate),
  );
  if (v === undefined) return { kind: 'none', reason: 'not_tracked' };
  const recordedAt = v.timestamp ?? vp.timestamp;
  const age = ageSecs(now, recordedAt);
  if (age > STALE_AFTER_SECS) return { kind: 'none', reason: 'position_stale' };
  return { kind: 'live', lat: v.lat, lon: v.lon, bearing: v.bearing, recordedAt, ageSecs: age };
}

export interface PathPoint {
  readonly stopId: string;
  readonly lat: number;
  readonly lon: number;
}

/**
 * The stops the leg's trip calls at from the boarding stop to the alighting stop, in order,
 * as the line to draw. Stop positions, not the street path: the loader does not keep GTFS
 * shapes. Null when the timetable does not have that trip on that service date (another feed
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
