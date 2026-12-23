// The timetable without the stops LTC says its buses will skip (CLAUDE.md §5.2 step 4), so a plan
// does not send a student to a stop the detour passes by.
//
// The only evidence used is a Trip Updates entry for that trip, on that service date, marking
// that stop SKIPPED (or the whole trip CANCELED, which skips every stop): the same evidence the
// monitor breaks a plan on. Measured on real captures (DECISIONS 2026-12-23):
// - At 03:32 on 2026-12-23 the feed was fresh and already listed the day's detoured trips,
//   05:29 to 02:00, each with its skipped stops; trips with nothing changed are not listed yet.
// - Service alerts are not used. An alert naming a stop does not mean the stop is closed: DETOUR
//   alerts name replacement stops that every bus serves (02 at HIGBDUN2, TEGEDUN2), delay notices
//   name the whole route, and an open-ended closure alert stayed up after buses were serving the
//   stop again (02 at DUNDWEL2, 2026-12-02 evening). A false closure removes a good bus.

import { indexLive } from './live.ts';
import type { TripUpdatesFeed } from './rt.ts';
import type { DayTrip, StopVisit, Timetable } from './timetable.ts';

/**
 * `tt` with boarding and alighting switched off wherever `feed` says the trip skips the stop.
 * The bus still runs through, so its other stops stay usable. `tt` itself when nothing applies.
 * The caller passes only a fresh feed (§5.5).
 */
export function withoutSkippedStops(tt: Timetable, feed: TripUpdatesFeed): Timetable {
  const live = indexLive(feed);
  // Only these are looked up in `live`: at night the feed lists 46,000 stops and skips 1,500.
  const skips = new Map<string, Set<number>>();
  const canceled = new Set<string>();
  for (const t of feed.trips) {
    if (t.relationship === 'CANCELED') canceled.add(t.tripId);
    for (const s of t.stops) {
      if (!s.skipped) continue;
      const seqs = skips.get(t.tripId);
      if (seqs) seqs.add(s.stopSequence);
      else skips.set(t.tripId, new Set([s.stopSequence]));
    }
  }
  const replaced = new Map<DayTrip, DayTrip>();
  for (const trip of tt.trips) {
    const seqs = skips.get(trip.trip.tripId);
    const whole = canceled.has(trip.trip.tripId);
    if (seqs === undefined && !whole) continue;
    const stopTimes = trip.stopTimes.map((st) => {
      if (!whole && seqs?.has(st.stopSequence) !== true) return st;
      const { kind } = live.at(trip.trip.tripId, trip.serviceDate, st.stopSequence, st.stopId);
      if (kind !== 'skipped' && kind !== 'canceled') return st;
      return { ...st, pickupType: 1, dropOffType: 1 } as const;
    });
    if (stopTimes.some((st, i) => st !== trip.stopTimes[i])) {
      replaced.set(trip, { ...trip, stopTimes });
    }
  }
  if (replaced.size === 0) return tt;

  const swap = (v: StopVisit): StopVisit => {
    const trip = replaced.get(v.trip);
    return trip === undefined ? v : { ...v, trip, stopTime: trip.stopTimes[v.index] ?? v.stopTime };
  };
  return {
    ...tt,
    trips: tt.trips.map((t) => replaced.get(t) ?? t),
    visits: new Map([...tt.visits].map(([stopId, list]) => [stopId, list.map(swap)])),
  };
}
