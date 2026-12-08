// "Where's my bus" (CLAUDE.md §2.4 F3, design 08; DECISIONS 2026-12-08): how far the student's
// bus is from their boarding stop, and when it should leave that stop. Pure: a leg, the
// timetable and the latest Trip Updates in, the stop progress out.
//
// Stops away come from Trip Updates, not from Vehicle Positions' `current_stop_sequence` or
// `stop_id`: on the committed fixtures (2026-11-30 to 2026-12-02) those two fields named
// different stops in about half of all positions, and where Trip Updates' next stop and
// `current_stop_sequence` differed by two or more, the bus's own position lay on the segment
// leading to Trip Updates' stop in 356 cases and to Vehicle Positions' in 24 (measured with a
// throwaway script, DECISIONS 2026-12-08). The bus's next stop is the first stop of our trip
// that live.ts does not call passed or skipped and whose expected departure is not before the
// feed's header. The departure is live only when live.ts gives a prediction (read through
// `expectedDeparture`); otherwise it is the timetable, and says so (§5.5).

import { serviceTimeToInstant } from '@bustle/shared';
import { expectedDeparture, indexLive, NO_LIVE } from './live.ts';
import type { TripUpdatesFeed } from './rt.ts';
import type { StopTime } from './static.ts';
import type { Timetable } from './timetable.ts';
import { STALE_AFTER_SECS, type LegRef } from './vehicle.ts';

export type BoardingState =
  /** The bus has not left the boarding stop yet. */
  | 'upcoming'
  /** The bus has left the boarding stop. */
  | 'passed'
  /** LTC says this trip will not stop there. */
  | 'skipped'
  /** LTC cancelled the trip. */
  | 'canceled';

export interface StopProgress {
  readonly boarding: BoardingState;
  /** When the bus should leave the boarding stop; null unless `upcoming`. */
  readonly departure: {
    readonly at: Temporal.Instant;
    readonly scheduledAt: Temporal.Instant;
    /** From a live prediction; false means the timetable (§5.5). */
    readonly live: boolean;
  } | null;
  /**
   * The stop the bus reaches next, and how many stops it still calls at up to and including
   * the boarding stop (skipped stops not counted; 1 = the boarding stop is next). Null unless the
   * bus is on our trip (`busOnTrip`), Trip Updates are fresh and name a bus for the trip, and the
   * boarding stop is `upcoming`.
   */
  readonly nextStopId: string | null;
  readonly stopsAway: number | null;
}

type StopState =
  | { readonly kind: 'upcoming'; readonly at: Temporal.Instant; readonly live: boolean }
  | { readonly kind: 'passed' | 'skipped' | 'canceled' };

/**
 * Stop progress for `leg`, or null when the timetable does not run that trip on that service
 * date. `tripUpdates` older than 120 s are not used (everything is then the timetable).
 */
export function stopProgress(
  tt: Timetable,
  leg: LegRef,
  tripUpdates: TripUpdatesFeed | null,
  now: Temporal.Instant,
  busOnTrip: boolean,
): StopProgress | null {
  const visit = (tt.visits.get(leg.fromStopId) ?? []).find(
    (v) => v.trip.trip.tripId === leg.tripId && v.trip.serviceDate.equals(leg.serviceDate),
  );
  if (visit === undefined) return null;
  const trip = visit.trip;

  const tu =
    tripUpdates !== null &&
    Math.floor(now.since(tripUpdates.timestamp).total('seconds')) <= STALE_AFTER_SECS
      ? tripUpdates
      : null;
  const ours = (tu?.trips ?? []).filter(
    (t) => t.tripId === leg.tripId && t.startDate.equals(leg.serviceDate),
  );
  const live = tu === null ? NO_LIVE : indexLive({ ...tu, trips: ours });

  const stateOf = (st: StopTime): StopState => {
    const timetabled = serviceTimeToInstant(tt.date, st.departureSecs + trip.offsetSecs);
    const l = live.at(leg.tripId, leg.serviceDate, st.stopSequence, st.stopId);
    switch (l.kind) {
      case 'none':
        return { kind: 'upcoming', at: timetabled, live: false };
      case 'canceled':
      case 'skipped':
      case 'passed':
        return { kind: l.kind };
      case 'predicted': {
        const at = expectedDeparture(
          { time: l.departAt, scheduled: l.departScheduledAt },
          timetabled,
        );
        // LTC's own past: the bus has left (live.ts keeps some passed stops listed).
        if (tu !== null && Temporal.Instant.compare(at, tu.timestamp) < 0)
          return { kind: 'passed' };
        return { kind: 'upcoming', at, live: true };
      }
    }
  };

  const boarding = stateOf(visit.stopTime);
  if (boarding.kind !== 'upcoming') {
    return { boarding: boarding.kind, departure: null, nextStopId: null, stopsAway: null };
  }
  const departure = {
    at: boarding.at,
    scheduledAt: serviceTimeToInstant(tt.date, visit.departSecs),
    live: boarding.live,
  };

  const tracked = ours[0]?.hasVehicle === true;
  if (!busOnTrip || !tracked) {
    return { boarding: 'upcoming', departure, nextStopId: null, stopsAway: null };
  }
  let nextStopId: string | null = null;
  let stopsAway = 0;
  for (const st of trip.stopTimes) {
    if (st.stopSequence > leg.fromSeq) break;
    if (stateOf(st).kind !== 'upcoming') continue;
    nextStopId ??= st.stopId;
    stopsAway++;
  }
  return { boarding: 'upcoming', departure, nextStopId, stopsAway };
}
