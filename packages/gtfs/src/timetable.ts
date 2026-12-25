// The trips running on one date, indexed by stop (CLAUDE.md §4.2, §5.2).
// Times are seconds after the plan date's service-day origin ("noon minus 12 h"), so a
// previous-day trip running past midnight sits at small positive seconds, DST included.

import { serviceDayOrigin } from '@busward/shared';
import { servicesOn } from './service.ts';
import type { Route, StaticFeed, Stop, StopTime, Trip } from './static.ts';

export interface IndexedTrip {
  readonly trip: Trip;
  /** Sorted by stop_sequence. */
  readonly stopTimes: readonly StopTime[];
}

/** Per-feed lookups; build once per loaded feed version, reuse for every date. */
export interface FeedIndex {
  readonly feed: StaticFeed;
  readonly stops: ReadonlyMap<string, Stop>;
  readonly routes: ReadonlyMap<string, Route>;
  readonly tripsByService: ReadonlyMap<string, readonly IndexedTrip[]>;
}

export function indexFeed(feed: StaticFeed): FeedIndex {
  const byTrip = new Map<string, StopTime[]>();
  for (const st of feed.stopTimes) {
    const list = byTrip.get(st.tripId);
    if (list) list.push(st);
    else byTrip.set(st.tripId, [st]);
  }
  const tripsByService = new Map<string, IndexedTrip[]>();
  for (const trip of feed.trips) {
    const stopTimes = (byTrip.get(trip.tripId) ?? []).sort(
      (a, b) => a.stopSequence - b.stopSequence,
    );
    const list = tripsByService.get(trip.serviceId);
    if (list) list.push({ trip, stopTimes });
    else tripsByService.set(trip.serviceId, [{ trip, stopTimes }]);
  }
  return {
    feed,
    stops: new Map(feed.stops.map((s) => [s.stopId, s])),
    routes: new Map(feed.routes.map((r) => [r.routeId, r])),
    tripsByService,
  };
}

/** A trip as run on one service date. */
export interface DayTrip extends IndexedTrip {
  /** The service date the trip belongs to (GTFS-RT start_date). */
  readonly serviceDate: Temporal.PlainDate;
  /** Added to this trip's GTFS seconds gives seconds after the plan date's origin. */
  readonly offsetSecs: number;
}

/** One trip calling at one stop. */
export interface StopVisit {
  readonly trip: DayTrip;
  /** Position in trip.stopTimes. */
  readonly index: number;
  readonly stopTime: StopTime;
  /** Plan-date seconds. */
  readonly arriveSecs: number;
  readonly departSecs: number;
}

export interface Timetable {
  readonly date: Temporal.PlainDate;
  readonly index: FeedIndex;
  readonly trips: readonly DayTrip[];
  /** Visits per stop_id, sorted by departure. Stop IDs are never merged (§4.2). */
  readonly visits: ReadonlyMap<string, readonly StopVisit[]>;
}

/** pickup_type 1 means no boarding; 2 (phone) and 3 (ask driver) still allow it. */
export const canBoard = (st: StopTime) => st.pickupType !== 1;
/** drop_off_type 1 means no alighting. */
export const canAlight = (st: StopTime) => st.dropOffType !== 1;

/**
 * Trips running on `date` plus the previous service day's trips (some run past midnight
 * into this date). Which feed version applies to the date is the caller's choice
 * (`versionFor`).
 */
export function timetableOn(index: FeedIndex, date: Temporal.PlainDate): Timetable {
  const origin = serviceDayOrigin(date);
  const trips: DayTrip[] = [];
  for (const serviceDate of [date.subtract({ days: 1 }), date]) {
    const offsetSecs = serviceDayOrigin(serviceDate).since(origin).total('seconds');
    const services = servicesOn(serviceDate, index.feed.calendar, index.feed.calendarDates);
    for (const serviceId of services) {
      for (const t of index.tripsByService.get(serviceId) ?? []) {
        trips.push({ ...t, serviceDate, offsetSecs });
      }
    }
  }
  const visits = new Map<string, StopVisit[]>();
  for (const trip of trips) {
    trip.stopTimes.forEach((stopTime, i) => {
      const v: StopVisit = {
        trip,
        index: i,
        stopTime,
        arriveSecs: stopTime.arrivalSecs + trip.offsetSecs,
        departSecs: stopTime.departureSecs + trip.offsetSecs,
      };
      const list = visits.get(stopTime.stopId);
      if (list) list.push(v);
      else visits.set(stopTime.stopId, [v]);
    });
  }
  for (const list of visits.values()) list.sort((a, b) => a.departSecs - b.departSecs);
  return { date, index, trips, visits };
}
