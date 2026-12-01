// Live state of one stop on one trip, from the latest Trip Updates feed (CLAUDE.md §4.2, §5.3).
// Matched on trip_id + start_date (the service date), then stop_sequence.
//
// LTC drops a stop from its trip's update once the bus has passed it (observe.ts, measured
// 2026-11-25), so a trip in the feed without the stop, at a lower sequence than the first stop
// still listed, means the bus has gone.

import type { RtStopEvent, RtStopUpdate, TripUpdatesFeed } from './rt.ts';

export type LiveStop =
  /** Trip not in the feed (not started, no tracking, or feed stale): use the schedule. */
  | { readonly kind: 'none' }
  | { readonly kind: 'canceled' }
  | { readonly kind: 'skipped' }
  /** The bus has already left this stop. */
  | { readonly kind: 'passed' }
  | {
      readonly kind: 'predicted';
      /** Predicted departure (arrival if the feed gave only that). Read with `expectedDeparture`. */
      readonly departAt: Temporal.Instant;
      /** LTC's `scheduled_time` for that same event; null if absent. */
      readonly departScheduledAt: Temporal.Instant | null;
      /** Predicted arrival (departure if the feed gave only that). */
      readonly arriveAt: Temporal.Instant;
    };

export interface LiveIndex {
  at(tripId: string, serviceDate: Temporal.PlainDate, stopSequence: number): LiveStop;
}

/** For a stale or missing feed (§5.5): everything falls back to the schedule. */
export const NO_LIVE: LiveIndex = { at: () => ({ kind: 'none' }) };

interface LiveTrip {
  canceled: boolean;
  stops: Map<number, RtStopUpdate>;
  firstSeq: number;
}

export function indexLive(feed: TripUpdatesFeed): LiveIndex {
  const trips = new Map<string, LiveTrip>();
  for (const t of feed.trips) {
    const key = `${t.tripId}|${t.startDate.toString()}`;
    // LTC sends each ADDED trip twice (once as DUPLICATED); the first entity wins.
    if (trips.has(key)) continue;
    const stops = new Map(t.stops.map((s) => [s.stopSequence, s]));
    trips.set(key, {
      canceled: t.relationship === 'CANCELED',
      stops,
      // No stop updates at all: nothing to say about any stop.
      firstSeq: stops.size === 0 ? -Infinity : Math.min(...stops.keys()),
    });
  }
  return {
    at(tripId, serviceDate, stopSequence) {
      const trip = trips.get(`${tripId}|${serviceDate.toString()}`);
      if (trip === undefined) return { kind: 'none' };
      if (trip.canceled) return { kind: 'canceled' };
      const s = trip.stops.get(stopSequence);
      if (s === undefined) {
        return stopSequence < trip.firstSeq ? { kind: 'passed' } : { kind: 'none' };
      }
      if (s.skipped) return { kind: 'skipped' };
      const depart = s.departure ?? s.arrival;
      const arriveAt = (s.arrival ?? s.departure)?.time;
      if (depart === null || arriveAt === undefined) return { kind: 'none' };
      return {
        kind: 'predicted',
        departAt: depart.time,
        departScheduledAt: depart.scheduled,
        arriveAt,
      };
    },
  };
}

/**
 * When the bus can be expected to leave a stop, from LTC's predicted departure and our
 * timetabled one. At a timed wait (timetabled departure later than arrival), LTC gives trips it
 * is not yet tracking a departure equal to the timetabled *arrival*, in both `time` and
 * `scheduled_time` (measured 2026-11-30 on the schedule in force: 600 of 1,118 layover
 * predictions, all on such trips; a tracked trip's departure was never before the timetable).
 * That `scheduled_time` is earlier than ours, and the bus will not leave before its timetabled
 * departure. Everywhere else `scheduled_time` matches ours and an early prediction stands
 * (§5.3: an early bus matters as much as a late one).
 */
export function expectedDeparture(
  predicted: RtStopEvent,
  timetabled: Temporal.Instant,
): Temporal.Instant {
  const before = (a: Temporal.Instant) => Temporal.Instant.compare(a, timetabled) < 0;
  const ignoresWait = predicted.scheduled !== null && before(predicted.scheduled);
  return ignoresWait && before(predicted.time) ? timetabled : predicted.time;
}
