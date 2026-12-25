import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { departuresAt } from '@busward/gtfs/departures';
import type { TripUpdatesFeed } from '@busward/gtfs/rt';
import { DeparturesQuery, DeparturesResponse, transitDate, type Clock } from '@busward/shared';
import type { Timetables } from '../engine/timetables.ts';
import { STALE_AFTER_SECONDS } from '../feeds/poller.ts';
import { ApiError, parseRequest } from './errors.ts';
import { reliabilityFor } from './reliability.ts';

export interface DeparturesDeps {
  pool: pg.Pool;
  clock: Clock;
  timetables: Timetables;
  /** Latest Trip Updates feed from the poller; null if none received (or not polling). */
  currentTripUpdates: () => TripUpdatesFeed | null;
}

export function departureRoutes(app: FastifyInstance, deps: DeparturesDeps): void {
  app.get('/v1/departures', async (request) => {
    const stopId = parseRequest(DeparturesQuery, request.query).stop_id;
    const now = deps.clock();
    const day = await deps.timetables.forDate(transitDate(now));
    if (day === null) {
      throw new ApiError(503, 'no_static_feed', 'No schedule is in force today');
    }
    if (!day.timetable.index.stops.has(stopId)) {
      throw new ApiError(404, 'stop_not_found', 'No such stop');
    }
    // §5.5: a stale feed (same rule as the poller's isStale) is not live data.
    const latest = deps.currentTripUpdates();
    const stale =
      latest !== null &&
      Math.floor(now.since(latest.timestamp).total('seconds')) > STALE_AFTER_SECONDS;
    const feed = latest !== null && !stale ? latest : null;
    const departures = departuresAt(day.timetable, stopId, now, feed);
    const reliability = await reliabilityFor(
      deps.pool,
      departures.map((d) => ({
        feedVersionId: day.version.id,
        tripId: d.tripId,
        serviceDate: d.serviceDate.toString(),
        stopId,
        scheduledAt: d.scheduledAt.toString(),
      })),
      request.log,
    );
    return DeparturesResponse.parse({
      stop_id: stopId,
      as_of: now.toString(),
      realtime: feed !== null ? 'live' : stale ? 'stale' : 'unavailable',
      realtime_as_of: feed?.timestamp.toString() ?? null,
      departures: departures.map((d, i) => ({
        trip_id: d.tripId,
        route_id: d.routeId,
        route_short_name: d.routeShortName,
        headsign: d.headsign,
        service_date: d.serviceDate.toString(),
        scheduled_at: d.scheduledAt.toString(),
        expected_at: d.expectedAt.toString(),
        time_source: d.timeSource,
        status: d.status,
        delay_minutes: d.delayMinutes,
        reliability: reliability[i] ?? null,
      })),
    });
  });
}
