// POST /v1/plans/:id/position (founder decision 2026-12-07; the first slice of Ride mode,
// CLAUDE.md §2.4, at the "While using" level): the phone's latest position during a commute's
// trip window, so the monitor re-plans from where the student is (gtfs/position.ts).
//
// §10.5: accepted only inside the trip window of an outbound commute the device owns; only the
// latest position per commute is kept (one row, replaced); never logged. The monitor deletes the
// row when the trip ends and retention after 24 h at the latest.

import type { FastifyInstance } from 'fastify';
import { TripPositionRequest } from '@busward/shared';
import { z } from 'zod';
import { ACTIVE_STATES } from '../engine/monitor-store.ts';
import { deviceIdOf } from './auth.ts';
import type { ApiDeps } from './deps.ts';
import { ApiError, parseRequest } from './errors.ts';

/** Glossary "trip window": from this long before the leave time until arrival. */
export const TRIP_WINDOW_BEFORE_LEAVE_MIN = 20;
/** A position older than this is no use for planning (POSITION_MAX_AGE_SECS) and is refused. */
export const MAX_POSITION_AGE_SECS = 120;
/** Phone clocks run a little ahead sometimes; more than this is refused. */
export const MAX_CLOCK_SKEW_SECS = 30;

export function positionRoutes(app: FastifyInstance, deps: ApiDeps): void {
  app.post('/v1/plans/:id/position', async (request, reply) => {
    const { id } = parseRequest(z.strictObject({ id: z.uuid() }), request.params);
    const body = parseRequest(TripPositionRequest, request.body);
    const now = deps.clock();
    const recordedAt = Temporal.Instant.from(body.recorded_at);
    const age = now.since(recordedAt).total('seconds');
    if (age > MAX_POSITION_AGE_SECS || age < -MAX_CLOCK_SKEW_SECS) {
      throw new ApiError(400, 'invalid_request', 'Invalid fields: recorded_at');
    }
    const deviceId = deviceIdOf(request);

    // Another device's plan and a plan that does not exist look the same (§10.3).
    const res = await deps.pool.query<{
      kind: string;
      state: string;
      leave_at: Date | null;
      arrival: Date | null;
    }>(
      `select kind, state, leave_at,
              (plan #>> '{primary,doorArrivalAt}')::timestamptz as arrival
         from commute_plans where id = $1 and device_id = $2`,
      [id, deviceId],
    );
    const plan = res.rows[0];
    if (plan === undefined) throw new ApiError(404, 'not_found', 'Plan not found');

    const ms = now.epochMilliseconds;
    const inWindow =
      plan.kind === 'outbound' &&
      (ACTIVE_STATES as readonly string[]).includes(plan.state) &&
      plan.leave_at !== null &&
      plan.arrival !== null &&
      ms >= plan.leave_at.getTime() - TRIP_WINDOW_BEFORE_LEAVE_MIN * 60_000 &&
      ms <= plan.arrival.getTime();
    if (!inWindow) {
      throw new ApiError(409, 'outside_trip_window', 'Outside the trip window');
    }

    // The latest fix wins; one arriving out of order does not replace a newer one.
    await deps.pool.query(
      `insert into trip_positions (plan_id, device_id, lat, lon, accuracy_m, recorded_at,
                                   received_at)
       values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (plan_id) do update
          set lat = excluded.lat, lon = excluded.lon, accuracy_m = excluded.accuracy_m,
              recorded_at = excluded.recorded_at, received_at = excluded.received_at
        where trip_positions.recorded_at <= excluded.recorded_at`,
      [id, deviceId, body.lat, body.lon, body.accuracy_m, recordedAt.toString(), now.toString()],
    );
    return reply.code(204).send();
  });
}
