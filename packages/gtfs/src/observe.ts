// Turn successive Trip Updates snapshots into "the bus passed this stop" observations for the
// feed logger (CLAUDE.md §4.4). Pure: time comes only from feed header timestamps.
//
// LTC drops a stop from its trip's update once the bus has passed it, and drops the whole trip
// when it ends; a dropped stop never comes back (measured 2026-11-25, DECISIONS.md). So a stop
// is final when it leaves the feed, and the observation is the last prediction seen for it.

import type { RtTripUpdate, TripUpdatesFeed } from './rt.ts';

/** A stop not seen for longer than this before it left the feed was not watched; discard it. */
export const MAX_UNWATCHED_SECONDS = 120;
/** A prediction still this far ahead when its stop vanished means the trip was pulled, not run. */
export const MAX_LEAD_SECONDS = 600;

export interface Observation {
  serviceDate: Temporal.PlainDate;
  tripId: string;
  stopSequence: number;
  routeId: string;
  directionId: 0 | 1 | null;
  stopId: string;
  /** Timetabled departure as sent by LTC; null if the feed never carried one for this stop. */
  scheduled: Temporal.Instant | null;
  /** Last predicted departure; null for skipped stops and cancelled trips. */
  observed: Temporal.Instant | null;
  /** observed − scheduled in seconds; null if either is unknown. */
  delaySecs: number | null;
  wasCanceled: boolean;
  wasSkipped: boolean;
}

export type DiscardReason = 'unwatched' | 'no_prediction' | 'vanished_early';

export interface TrackResult {
  observations: Observation[];
  discarded: Record<DiscardReason, number>;
  /** Repeat entities for a trip already seen in the same snapshot (LTC sends ADDED trips twice). */
  duplicates: number;
}

interface Tracked {
  serviceDate: Temporal.PlainDate;
  tripId: string;
  stopSequence: number;
  routeId: string;
  directionId: 0 | 1 | null;
  stopId: string;
  canceled: boolean;
  skipped: boolean;
  predicted: Temporal.Instant | null;
  scheduled: Temporal.Instant | null;
  lastSeen: Temporal.Instant;
}

const tripKey = (t: RtTripUpdate) => `${t.startDate.toString()}|${t.tripId}`;
const seconds = (a: Temporal.Instant, b: Temporal.Instant) =>
  Math.round(a.since(b).total('seconds'));

export class ObservationTracker {
  private readonly tracked = new Map<string, Tracked>();
  private last: Temporal.Instant | null = null;

  /** Stops currently being watched. */
  get size(): number {
    return this.tracked.size;
  }

  /**
   * Feed one snapshot. Snapshots must arrive in header-timestamp order; an older or repeated
   * one is ignored. Returns the stops that left the feed since the previous snapshot.
   */
  update(feed: TripUpdatesFeed): TrackResult {
    const result: TrackResult = {
      observations: [],
      discarded: { unwatched: 0, no_prediction: 0, vanished_early: 0 },
      duplicates: 0,
    };
    if (this.last !== null && Temporal.Instant.compare(feed.timestamp, this.last) <= 0) {
      return result;
    }
    this.last = feed.timestamp;

    const seenTrips = new Set<string>();
    const present = new Set<string>();
    for (const trip of feed.trips) {
      const tk = tripKey(trip);
      if (seenTrips.has(tk)) {
        result.duplicates++;
        continue;
      }
      seenTrips.add(tk);
      const canceled = trip.relationship === 'CANCELED';
      for (const s of trip.stops) {
        const key = `${tk}|${String(s.stopSequence)}`;
        present.add(key);
        const prev = this.tracked.get(key);
        const event = s.departure ?? s.arrival;
        this.tracked.set(key, {
          serviceDate: trip.startDate,
          tripId: trip.tripId,
          stopSequence: s.stopSequence,
          routeId: trip.routeId,
          directionId: trip.directionId ?? prev?.directionId ?? null,
          stopId: s.stopId,
          canceled,
          skipped: s.skipped,
          // A skipped stop often has no times; keep what an earlier snapshot said.
          predicted: event?.time ?? prev?.predicted ?? null,
          scheduled: event?.scheduled ?? prev?.scheduled ?? null,
          lastSeen: feed.timestamp,
        });
      }
    }

    for (const [key, t] of this.tracked) {
      if (present.has(key)) continue;
      this.tracked.delete(key);
      const final = finalize(t, feed.timestamp);
      if (typeof final === 'string') result.discarded[final]++;
      else result.observations.push(final);
    }
    return result;
  }
}

function finalize(t: Tracked, goneAt: Temporal.Instant): Observation | DiscardReason {
  if (seconds(goneAt, t.lastSeen) > MAX_UNWATCHED_SECONDS) return 'unwatched';
  const base = {
    serviceDate: t.serviceDate,
    tripId: t.tripId,
    stopSequence: t.stopSequence,
    routeId: t.routeId,
    directionId: t.directionId,
    stopId: t.stopId,
    scheduled: t.scheduled,
    wasCanceled: t.canceled,
    wasSkipped: t.skipped,
  };
  if (t.canceled || t.skipped) return { ...base, observed: null, delaySecs: null };
  if (t.predicted === null) return 'no_prediction';
  if (seconds(t.predicted, goneAt) > MAX_LEAD_SECONDS) return 'vanished_early';
  return {
    ...base,
    observed: t.predicted,
    delaySecs: t.scheduled === null ? null : seconds(t.predicted, t.scheduled),
  };
}
