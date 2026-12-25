// Finding a planned ride again in another version of the timetable (CLAUDE.md §4.1: each zip
// renumbers every trip_id, so a trip can only be recognised by what it does).

import { serviceTimeToInstant } from '@busward/shared';
import { canAlight, canBoard, type Timetable } from './timetable.ts';

/** What stays the same about a ride when LTC renumbers its trips. */
export interface Ride {
  readonly routeId: string;
  readonly serviceDate: Temporal.PlainDate;
  readonly fromStopId: string;
  readonly toStopId: string;
  /** Timetabled times. */
  readonly departAt: Temporal.Instant;
  readonly arriveAt: Temporal.Instant;
}

/** Where `tt` runs that ride: the live-data key's trip-specific part (§4.2). */
export interface RideIn {
  readonly tripId: string;
  readonly fromSeq: number;
  readonly toSeq: number;
}

/**
 * Every trip in `tt` with the same route, service date, stops and timetabled departure and
 * arrival, where the student may board and get off. LTC does run two trips at the same time on
 * one route, so the caller decides what more than one means.
 */
export function sameRides(tt: Timetable, ride: Ride): RideIn[] {
  const out: RideIn[] = [];
  for (const v of tt.visits.get(ride.fromStopId) ?? []) {
    const { trip, serviceDate, stopTimes } = v.trip;
    if (trip.routeId !== ride.routeId || !serviceDate.equals(ride.serviceDate)) continue;
    const at = (secs: number) => serviceTimeToInstant(serviceDate, secs);
    if (!canBoard(v.stopTime) || !at(v.stopTime.departureSecs).equals(ride.departAt)) continue;
    const off = stopTimes
      .slice(v.index + 1)
      .find(
        (st) =>
          st.stopId === ride.toStopId && canAlight(st) && at(st.arrivalSecs).equals(ride.arriveAt),
      );
    if (off === undefined) continue;
    out.push({ tripId: trip.tripId, fromSeq: v.stopTime.stopSequence, toSeq: off.stopSequence });
  }
  return out;
}
