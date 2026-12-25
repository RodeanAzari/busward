// GET /v1/plans/:id/vehicle (Phase 2 map, CLAUDE.md §2.4 F3; DECISIONS 2026-12-08): where the
// student's bus is, for the Map tab. §7.2 sketched `GET /vehicles?plan_id=`; the plan id goes in
// the path instead, like the other /plans/:id routes, so nothing about the device is in a query
// string. The bus is the first one of the plan in force (after a re-plan, the new one), matched
// to LTC's Vehicle Positions in gtfs/vehicle.ts (before its trip starts, the bus LTC named for it
// while it finishes its previous trip). `progress` is "Where's my bus" (design 08): stops away,
// the departure from the boarding stop and the stop list, from Trip Updates (gtfs/progress.ts).
// Vehicle positions are public LTC data; the only user data here is which plan, and only the
// owning device can ask (§10.3).

import type { FastifyInstance } from 'fastify';
import type { TripUpdatesFeed } from '@busward/gtfs/rt';
import type { VehiclePositionsFeed } from '@busward/gtfs/rt-vehicles';
import { stopProgress } from '@busward/gtfs/progress';
import { legOnTrip, type Leg } from '@busward/gtfs/search';
import { legPath, vehicleForLeg, type LegRef } from '@busward/gtfs/vehicle';
import {
  PlanVehicleResponse,
  transitDate,
  TripVehicleRequest,
  TripVehicleResponse,
} from '@busward/shared';
import { z } from 'zod';
import { inForce, PENDING_SENT_SQL } from '../engine/monitor-store.ts';
import type { DayTimetable, Timetables } from '../engine/timetables.ts';
import { deviceIdOf } from './auth.ts';
import type { ApiDeps } from './deps.ts';
import { ApiError, parseRequest } from './errors.ts';
import { legShape } from './leg-shape.ts';

export interface VehicleDeps extends ApiDeps {
  /** Latest Trip Updates feed from the poller; null if none received (or not polling). */
  currentTripUpdates: () => TripUpdatesFeed | null;
  /** Latest Vehicle Positions feed from the poller; null if none received (or not polling). */
  currentVehiclePositions: () => VehiclePositionsFeed | null;
  /** For the stops the bus calls at and the route's name. */
  timetables: Timetables;
}

interface Row {
  kind: 'outbound' | 'return';
  state: string;
  plan: { status?: string } | null;
  monitor: unknown;
  pending_sent: boolean;
}

export function vehicleRoutes(app: FastifyInstance, deps: VehicleDeps): void {
  app.get('/v1/plans/:id/vehicle', async (request) => {
    const { id } = parseRequest(z.strictObject({ id: z.uuid() }), request.params);
    const now = deps.clock();
    // Another device's plan and a plan that does not exist look the same (§10.3).
    const res = await deps.pool.query<Row>(
      `select p.kind, p.state, p.plan, p.monitor, ${PENDING_SENT_SQL} as pending_sent
         from commute_plans p where p.id = $1 and p.device_id = $2`,
      [id, deviceIdOf(request)],
    );
    const row = res.rows[0];
    if (row === undefined) throw new ApiError(404, 'not_found', 'Plan not found');

    // Return trips and no-route commutes have no single planned bus.
    if (row.kind !== 'outbound' || row.plan?.status !== 'PLANNED') {
      return PlanVehicleResponse.parse({
        plan_id: id,
        as_of: now.toString(),
        trip: null,
        vehicle: null,
        reason: 'no_trip',
        progress: null,
      });
    }
    const leg = inForce(row).plan.primary.legs[0];
    // The stored plan schema requires at least one leg; a row without is corrupt.
    if (leg === undefined) throw new Error('planned commute has no legs');

    const day = await deps.timetables.forDate(leg.serviceDate);
    return PlanVehicleResponse.parse({ plan_id: id, ...(await legVehicle(deps, leg, day, now)) });
  });
}

/**
 * POST /v1/trips/vehicle (founder decision 2026-12-09, Map tab): the same answer as the plan
 * route, for a leg the phone names instead of a stored plan's first bus (the next bus home, the
 * bus to the next class). Polled every 30 s while the Map tab is open, so it has its own
 * per-device limit (app.ts). The leg is rebuilt from the timetable, never trusted from the
 * client: the trip must run on that service date and serve the stops in that order. Only today's
 * transit date or the day before (a trip still running after midnight). Privacy: the body says
 * which bus a student takes, so nothing is stored or logged; the schema refuses any other field.
 */
export function tripVehicleRoutes(app: FastifyInstance, deps: VehicleDeps): void {
  app.post('/v1/trips/vehicle', async (request) => {
    const body = parseRequest(TripVehicleRequest, request.body);
    const now = deps.clock();
    const today = transitDate(now);
    const date = Temporal.PlainDate.from(body.service_date);
    const notFound = () => new ApiError(404, 'trip_not_found', 'No such trip on that date');
    if (!date.equals(today) && !date.equals(today.subtract({ days: 1 }))) throw notFound();
    const day = await deps.timetables.forDate(date);
    if (day === null) throw new ApiError(503, 'no_timetable', 'No timetable for that date');
    const leg = legOnTrip(day.timetable, body.trip_id, date, body.from_stop_id, body.to_stop_id);
    if (leg === null) throw notFound();
    return TripVehicleResponse.parse(await legVehicle(deps, leg, day, now));
  });
}

/** The bus, path, shape and stop progress of one leg: the body of both vehicle routes. */
async function legVehicle(
  deps: VehicleDeps,
  leg: LegRef & Pick<Leg, 'routeId' | 'toStopId'>,
  day: DayTimetable | null,
  now: Temporal.Instant,
): Promise<TripVehicleResponse> {
  const tt = day?.timetable ?? null;
  const path = tt === null ? null : legPath(tt, leg);
  const shape = day === null ? null : await legShape(deps.pool, day.version.id, day.timetable, leg);
  const tripUpdates = deps.currentTripUpdates();
  const v = vehicleForLeg(leg, { tripUpdates, vehicles: deps.currentVehiclePositions() }, now, tt);
  const onTrip = v.kind === 'live' && v.onTrip === 'this_trip';
  const progress = tt === null ? null : stopProgress(tt, leg, tripUpdates, now, onTrip);
  return {
    as_of: now.toString(),
    trip: {
      trip_id: leg.tripId,
      route_id: leg.routeId,
      route_short_name: tt?.index.routes.get(leg.routeId)?.shortName ?? null,
      service_date: leg.serviceDate.toString(),
      from_stop_id: leg.fromStopId,
      to_stop_id: leg.toStopId,
      path: (path ?? []).map((p) => ({ stop_id: p.stopId, lat: p.lat, lon: p.lon })),
      shape,
    },
    vehicle:
      v.kind === 'live'
        ? {
            lat: v.lat,
            lon: v.lon,
            bearing: v.bearing,
            recorded_at: v.recordedAt.toString(),
            age_seconds: v.ageSecs,
            status: v.onTrip === 'this_trip' ? 'on_this_trip' : 'finishing_previous_trip',
          }
        : null,
    reason: v.kind === 'live' ? null : v.reason,
    progress:
      progress === null
        ? null
        : {
            boarding: progress.boarding,
            departure:
              progress.departure === null
                ? null
                : {
                    at: progress.departure.at.toString(),
                    scheduled_at: progress.departure.scheduledAt.toString(),
                    live: progress.departure.live,
                  },
            stops_away: progress.stopsAway,
            next_stop_id: progress.nextStopId,
            stops:
              progress.stops?.map((st) => ({
                stop_id: st.stopId,
                stop_sequence: st.stopSequence,
                state: st.state,
                at: st.at?.toString() ?? null,
                live: st.live,
                role: st.role,
              })) ?? null,
          },
  };
}
