// Next departures at one stop, live where available (CLAUDE.md §7.2 GET /departures, §5.5).
// Pure: the caller supplies the timetable for today, the latest Trip Updates feed (or null when
// there is none or it is stale) and "now".
//
// Live data matches a static visit on trip_id + start_date (= the visit's service date, §4.2)
// and stop_sequence (+ stop_id, so a mismatched feed never lends a time to the wrong stop).
// LTC drops a stop from a trip's update once the bus has passed it (observe.ts header), so a
// trip in the feed whose updates all have higher sequences than this stop has already gone.

import { serviceTimeToInstant } from '@bustle/shared';
import { expectedDeparture } from './live.ts';
import type { RtStopUpdate, RtTripUpdate, TripUpdatesFeed } from './rt.ts';
import { canBoard, type StopVisit, type Timetable } from './timetable.ts';

export type DepartureStatus = 'scheduled' | 'on_time' | 'late' | 'early' | 'cancelled' | 'skipped';

export interface Departure {
  tripId: string;
  routeId: string;
  /** Null if the route is missing from the static feed (should not happen in a valid feed). */
  routeShortName: string | null;
  headsign: string | null;
  serviceDate: Temporal.PlainDate;
  stopSequence: number;
  scheduledAt: Temporal.Instant;
  /** The time to show: the live prediction when there is one, else the timetable. */
  expectedAt: Temporal.Instant;
  timeSource: 'live' | 'scheduled';
  status: DepartureStatus;
  /** expectedAt − scheduledAt in whole minutes (rounded); null unless timeSource is live. */
  delayMinutes: number | null;
}

export interface DepartureOptions {
  /** Show departures up to this many minutes after now. */
  windowMinutes?: number;
  limit?: number;
}

export const DEFAULT_WINDOW_MINUTES = 90;
export const DEFAULT_LIMIT = 10;
/** A live departure at least this much before the timetable is "early" (a bus may leave without you). */
export const EARLY_AFTER_SECONDS = 60;
/** A live departure at least this much after the timetable is "late". */
export const LATE_AFTER_SECONDS = 180;

/**
 * Relationships whose trip_id names the timetabled trip itself. ADDED/DUPLICATED entities are
 * extra service (LTC sends each added trip twice, once as each), so they never lend their times
 * to a timetabled trip.
 */
const MATCHES_STATIC = new Set<RtTripUpdate['relationship']>(['SCHEDULED', 'CANCELED']);

const key = (tripId: string, serviceDate: Temporal.PlainDate) =>
  `${serviceDate.toString()}|${tripId}`;

function liveTrips(feed: TripUpdatesFeed | null): Map<string, RtTripUpdate> {
  const out = new Map<string, RtTripUpdate>();
  if (feed === null) return out;
  for (const t of feed.trips) {
    if (!MATCHES_STATIC.has(t.relationship)) continue;
    const k = key(t.tripId, t.startDate);
    if (!out.has(k)) out.set(k, t);
  }
  return out;
}

function statusFor(delaySecs: number): DepartureStatus {
  if (delaySecs <= -EARLY_AFTER_SECONDS) return 'early';
  if (delaySecs >= LATE_AFTER_SECONDS) return 'late';
  return 'on_time';
}

/** Merge one visit with its live update; null means the bus has already passed the stop. */
function merge(
  timetable: Timetable,
  visit: StopVisit,
  live: RtTripUpdate | undefined,
): Departure | null {
  const { trip, stopTime } = visit;
  const scheduledAt = serviceTimeToInstant(timetable.date, visit.departSecs);
  const base: Departure = {
    tripId: trip.trip.tripId,
    routeId: trip.trip.routeId,
    routeShortName: timetable.index.routes.get(trip.trip.routeId)?.shortName ?? null,
    headsign: trip.trip.headsign,
    serviceDate: trip.serviceDate,
    stopSequence: stopTime.stopSequence,
    scheduledAt,
    expectedAt: scheduledAt,
    timeSource: 'scheduled',
    status: 'scheduled',
    delayMinutes: null,
  };
  if (live === undefined) return base;
  if (live.relationship === 'CANCELED') return { ...base, status: 'cancelled' };

  const update: RtStopUpdate | undefined = live.stops.find(
    (s) => s.stopSequence === stopTime.stopSequence && s.stopId === stopTime.stopId,
  );
  if (update === undefined) {
    const first = live.stops.reduce<number | null>(
      (min, s) => (min === null || s.stopSequence < min ? s.stopSequence : min),
      null,
    );
    if (first !== null && stopTime.stopSequence < first) return null; // already passed
    return base; // no prediction for this stop: show the timetable, honestly labelled
  }
  if (update.skipped) return { ...base, status: 'skipped' };
  const event = update.departure ?? update.arrival;
  if (event === null) return base;
  const predicted = expectedDeparture(event, scheduledAt);
  const delaySecs = predicted.since(scheduledAt).total('seconds');
  return {
    ...base,
    expectedAt: predicted,
    timeSource: 'live',
    status: statusFor(delaySecs),
    delayMinutes: Math.round(delaySecs / 60),
  };
}

/**
 * Departures from `stopId` shown between `now` and `now + windowMinutes`, sorted by the time
 * shown, at most `limit`. Visits where boarding is not allowed and a trip's last stop are left
 * out. Pass `feed = null` when there is no live data or it is stale: every time is then the
 * timetable's (§5.5: never present a scheduled time as live).
 *
 * The timetable for a date also holds the previous service day's after-midnight trips; trips
 * of the next service day are not included, which is fine because LTC service days start
 * after 04:00.
 */
export function departuresAt(
  timetable: Timetable,
  stopId: string,
  now: Temporal.Instant,
  feed: TripUpdatesFeed | null,
  options: DepartureOptions = {},
): Departure[] {
  const until = now.add({ minutes: options.windowMinutes ?? DEFAULT_WINDOW_MINUTES });
  const live = liveTrips(feed);
  const out: Departure[] = [];
  for (const visit of timetable.visits.get(stopId) ?? []) {
    if (!canBoard(visit.stopTime)) continue;
    if (visit.index === visit.trip.stopTimes.length - 1) continue; // arrives only
    const d = merge(
      timetable,
      visit,
      live.get(key(visit.trip.trip.tripId, visit.trip.serviceDate)),
    );
    if (d === null) continue;
    if (Temporal.Instant.compare(d.expectedAt, now) < 0) continue;
    if (Temporal.Instant.compare(d.expectedAt, until) > 0) continue;
    out.push(d);
  }
  out.sort(
    (a, b) =>
      Temporal.Instant.compare(a.expectedAt, b.expectedAt) ||
      Temporal.Instant.compare(a.scheduledAt, b.scheduledAt) ||
      a.tripId.localeCompare(b.tripId),
  );
  return out.slice(0, options.limit ?? DEFAULT_LIMIT);
}
