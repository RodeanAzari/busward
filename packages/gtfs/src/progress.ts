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
//
// `stops` is design 08's stop list: with the bus on our trip, the last stop it has passed, then
// every stop from the one it reaches next to the boarding stop (skipped ones kept and marked),
// then the alighting stop. Without it, the boarding and alighting stops only. Passed stops carry
// no time: LTC drops them from Trip Updates, so we have none we could stand behind. The
// alighting stop's time is its arrival, every other stop's its departure.

import { serviceTimeToInstant } from '@busward/shared';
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
  /** Design 08's stop list, in trip order; null unless the boarding stop is `upcoming`. */
  readonly stops: readonly ProgressStop[] | null;
}

export interface ProgressStop {
  readonly stopId: string;
  readonly stopSequence: number;
  /** `next`: the stop the bus reaches next (only with the bus on our trip). */
  readonly state: 'passed' | 'next' | 'upcoming' | 'skipped';
  /** Departure (arrival at the alighting stop); null for `passed` and `skipped`. */
  readonly at: Temporal.Instant | null;
  /** `at` is from a live prediction; false means the timetable (§5.5). */
  readonly live: boolean;
  readonly role: 'boarding' | 'alighting' | null;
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

  /** The stop's state, timed by its departure, or its arrival when `arrive`. */
  const stateOf = (st: StopTime, arrive = false): StopState => {
    const timetabled = serviceTimeToInstant(tt.date, st.departureSecs + trip.offsetSecs);
    const l = live.at(leg.tripId, leg.serviceDate, st.stopSequence, st.stopId);
    switch (l.kind) {
      case 'none': {
        const secs = arrive ? st.arrivalSecs : st.departureSecs;
        return {
          kind: 'upcoming',
          at: serviceTimeToInstant(tt.date, secs + trip.offsetSecs),
          live: false,
        };
      }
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
        return { kind: 'upcoming', at: arrive ? l.arriveAt : at, live: true };
      }
    }
  };

  const boarding = stateOf(visit.stopTime);
  if (boarding.kind !== 'upcoming') {
    return {
      boarding: boarding.kind,
      departure: null,
      nextStopId: null,
      stopsAway: null,
      stops: null,
    };
  }
  const departure = {
    at: boarding.at,
    scheduledAt: serviceTimeToInstant(tt.date, visit.departSecs),
    live: boarding.live,
  };

  const toRow = (
    st: StopTime,
    state: StopState,
    role: ProgressStop['role'],
    next = false,
  ): ProgressStop => ({
    stopId: st.stopId,
    stopSequence: st.stopSequence,
    state:
      state.kind === 'upcoming'
        ? next
          ? 'next'
          : 'upcoming'
        : state.kind === 'skipped'
          ? 'skipped'
          : 'passed',
    at: state.kind === 'upcoming' ? state.at : null,
    live: state.kind === 'upcoming' && state.live,
    role,
  });
  const alightStop = trip.stopTimes.find((st) => st.stopSequence === leg.toSeq);
  const alighting =
    alightStop === undefined ? [] : [toRow(alightStop, stateOf(alightStop, true), 'alighting')];

  const tracked = ours[0]?.hasVehicle === true;
  if (!busOnTrip || !tracked) {
    return {
      boarding: 'upcoming',
      departure,
      nextStopId: null,
      stopsAway: null,
      stops: [toRow(visit.stopTime, boarding, 'boarding'), ...alighting],
    };
  }
  const upTo = trip.stopTimes
    .filter((st) => st.stopSequence <= leg.fromSeq)
    .map((st) => ({ st, state: stateOf(st) }));
  // The boarding stop is upcoming, so there is a next stop at or before it.
  const nextIdx = upTo.findIndex((x) => x.state.kind === 'upcoming');
  const lastPassed = upTo.slice(0, nextIdx).findLastIndex((x) => x.state.kind === 'passed');
  const shown = upTo.slice(lastPassed === -1 ? nextIdx : lastPassed);
  const stops = shown.map(({ st, state }) =>
    toRow(st, state, st.stopSequence === leg.fromSeq ? 'boarding' : null, st === upTo[nextIdx]?.st),
  );
  const nextStopId = upTo[nextIdx]?.st.stopId ?? null;
  const stopsAway = upTo.filter((x) => x.state.kind === 'upcoming').length;
  return {
    boarding: 'upcoming',
    departure,
    nextStopId,
    stopsAway,
    stops: [...stops, ...alighting],
  };
}
