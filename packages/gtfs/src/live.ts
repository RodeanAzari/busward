// Live state of one stop on one trip, from the latest Trip Updates feed (CLAUDE.md §4.2, §5.3).
// Matched on trip_id + start_date (the service date), then stop_sequence + stop_id. This is the
// one live matcher: the monitor, /today and /departures all read live data through it.
//
// stop_id is checked because LTC's live stop list can differ from the static trip (2026-11-30:
// trip 2320649 listed a sixth stop, EXEWONDE, that the zip's five-stop trip does not have). An
// update at the right sequence for another stop is no data for this stop, never a time for it.
//
// Every relationship is read, ADDED and DUPLICATED included: on the matched 2026-11-30 feed the
// one ADDED trip (2316438, route 10, sent twice, once ADDED and once DUPLICATED, identical
// stops) is a timetabled trip in the zip, with the same stops and scheduled_time equal to the
// static time. The first copy is used.
//
// LTC drops a stop from its trip's update once the bus has passed it (observe.ts, measured
// 2026-11-25), so a trip in the feed without the stop, at a lower sequence than the first stop
// still listed, means the bus has gone. On some trips LTC also keeps stale updates for the first
// few stops, all timed before the feed header, after the bus has moved on (2026-12-01: trip
// 2314270 kept seqs 1–8, timed ~23:33, while the bus was past seq 37). So a missing stop is
// passed when a stop is listed above it and every stop listed below it is past: not skipped and
// every time it carries before the header. Measured on the 2026-11-24/25, 11-30 and 12-01
// captures: no stop this calls passed ever came back in a later snapshot (DECISIONS
// 2026-12-02). With nothing listed below, this is the plain rule above.
//
// LTC lists trips no bus has been named for yet (no `trip_update.vehicle`), with every time
// equal to its `scheduled_time`: the timetable, not a prediction. Measured on the 2026-11-30
// and 2026-12-02 captures (DECISIONS 2026-12-02): 229 of 478 trips on a Monday evening, 833 of
// 1,127 on a Wednesday midday; in 37,028 trip-snapshots no such time differed from
// `scheduled_time` or changed between snapshots. Such a stop is "no live data" (§5.5: never
// present a scheduled time as live), so the timetable is shown, labelled as scheduled. A trip
// whose bus is named but still finishing its previous trip keeps its times as live: they move
// with that bus and were as accurate as tracked trips'. A no-vehicle time that differs from
// its `scheduled_time` is not a copy and stays a prediction.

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
  /** `stopId` is the static stop at `stopSequence` on that trip. */
  at(
    tripId: string,
    serviceDate: Temporal.PlainDate,
    stopSequence: number,
    stopId: string,
  ): LiveStop;
}

/** For a stale or missing feed (§5.5): everything falls back to the schedule. */
export const NO_LIVE: LiveIndex = { at: () => ({ kind: 'none' }) };

interface LiveTrip {
  canceled: boolean;
  /** LTC has named a bus for the trip; without one, timetable copies are not predictions. */
  hasVehicle: boolean;
  stops: Map<number, RtStopUpdate>;
  /** A stop not listed and below this sequence has been passed. */
  passedBelow: number;
}

/** Not skipped, and every time it carries is before the header: LTC's own past. */
function isPast(s: RtStopUpdate, header: Temporal.Instant): boolean {
  const times = [s.arrival, s.departure].filter((e) => e !== null);
  return (
    !s.skipped &&
    times.length > 0 &&
    times.every((e) => Temporal.Instant.compare(e.time, header) < 0)
  );
}

/** Every time the stop carries is its own `scheduled_time`. */
function isTimetableCopy(s: RtStopUpdate): boolean {
  const events = [s.arrival, s.departure].filter((e) => e !== null);
  return (
    events.length > 0 &&
    events.every((e) => e.scheduled !== null && Temporal.Instant.compare(e.time, e.scheduled) === 0)
  );
}

/**
 * The lowest listed stop that is not past; the highest listed stop if all are past (nothing is
 * concluded above the last listed stop). -Infinity with no stop updates.
 */
function passedBelow(stops: readonly RtStopUpdate[], header: Temporal.Instant): number {
  const sorted = [...stops].sort((a, b) => a.stopSequence - b.stopSequence);
  const last = sorted.at(-1);
  if (last === undefined) return -Infinity;
  return (sorted.find((s) => !isPast(s, header)) ?? last).stopSequence;
}

export function indexLive(feed: TripUpdatesFeed): LiveIndex {
  const trips = new Map<string, LiveTrip>();
  for (const t of feed.trips) {
    const key = `${t.tripId}|${t.startDate.toString()}`;
    // LTC sends each ADDED trip twice (once as DUPLICATED, identical); the first entity wins.
    if (trips.has(key)) continue;
    const stops = new Map(t.stops.map((s) => [s.stopSequence, s]));
    trips.set(key, {
      canceled: t.relationship === 'CANCELED',
      hasVehicle: t.hasVehicle,
      stops,
      passedBelow: passedBelow(t.stops, feed.timestamp),
    });
  }
  return {
    at(tripId, serviceDate, stopSequence, stopId) {
      const trip = trips.get(`${tripId}|${serviceDate.toString()}`);
      if (trip === undefined) return { kind: 'none' };
      if (trip.canceled) return { kind: 'canceled' };
      const s = trip.stops.get(stopSequence);
      if (s === undefined) {
        return stopSequence < trip.passedBelow ? { kind: 'passed' } : { kind: 'none' };
      }
      if (s.stopId !== stopId) return { kind: 'none' };
      if (s.skipped) return { kind: 'skipped' };
      if (!trip.hasVehicle && isTimetableCopy(s)) return { kind: 'none' };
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
