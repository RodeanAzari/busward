import type { FastifyInstance } from 'fastify';
import { TodayResponse, transitDate, type TodayOption } from '@bustle/shared';
import { deviceIdOf } from './auth.ts';
import type { ApiDeps } from './deps.ts';

/** The planner's option as stored in commute_plans.plan (Temporal values serialised). */
interface StoredOption {
  kind: 'direct' | 'transfer';
  leaveAt: string;
  doorArrivalAt: string;
  legs: {
    tripId: string;
    routeId: string;
    serviceDate: string;
    fromStopId: string;
    toStopId: string;
    departAt: string;
    arriveAt: string;
  }[];
}
interface StoredPlan {
  status: string;
  primary?: StoredOption;
  backup?: { option: StoredOption; minutesLate: number } | null;
  safe?: StoredOption | null;
  walkInstead?: { minutes: number } | null;
  next?: StoredOption[];
  lastBus?: StoredOption;
}

const option = (o: StoredOption): TodayOption => ({
  kind: o.kind,
  leave_at: o.leaveAt,
  door_arrival_at: o.doorArrivalAt,
  legs: o.legs.map((l) => ({
    trip_id: l.tripId,
    route_id: l.routeId,
    service_date: l.serviceDate,
    from_stop_id: l.fromStopId,
    to_stop_id: l.toStopId,
    depart_at: l.departAt,
    arrive_at: l.arriveAt,
  })),
});

export function todayRoutes(app: FastifyInstance, deps: ApiDeps): void {
  app.get('/v1/today', async (request) => {
    const date = transitDate(deps.clock()).toString();
    const res = await deps.pool.query<{
      id: string;
      item_id: string;
      kind: 'outbound' | 'return';
      state: string;
      target_at: Date;
      leave_at: Date | null;
      plan: StoredPlan;
    }>(
      `select id, item_id, kind, state, target_at, leave_at, plan from commute_plans
        where device_id = $1 and service_date = $2 order by target_at, kind`,
      [deviceIdOf(request), date],
    );
    const iso = (d: Date) => Temporal.Instant.fromEpochMilliseconds(d.getTime()).toString();
    return TodayResponse.parse({
      date,
      times: 'scheduled',
      campus_data: 'stand_in',
      commutes: res.rows.map((r) => ({
        id: r.id,
        item_id: r.item_id,
        kind: r.kind,
        state: r.state,
        target_at: iso(r.target_at),
        leave_at: r.leave_at === null ? null : iso(r.leave_at),
        primary: r.plan.primary === undefined ? null : option(r.plan.primary),
        backup:
          r.plan.backup == null
            ? null
            : { option: option(r.plan.backup.option), minutes_late: r.plan.backup.minutesLate },
        safe: r.plan.safe == null ? null : option(r.plan.safe),
        walk_instead_minutes: r.plan.walkInstead?.minutes ?? null,
        next: (r.plan.next ?? []).map(option),
        last_bus: r.plan.lastBus === undefined ? null : option(r.plan.lastBus),
      })),
    });
  });
}
