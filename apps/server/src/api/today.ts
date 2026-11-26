import type { FastifyInstance } from 'fastify';
import { indexLive, NO_LIVE, type LiveIndex } from '@bustle/gtfs/live';
import { forecast, type WatchOption } from '@bustle/gtfs/monitor';
import type { TripUpdatesFeed } from '@bustle/gtfs/rt';
import {
  TodayResponse,
  transitDate,
  type ScheduledReason,
  type TodayForecast,
  type TodayMonitor,
  type TodayOption,
} from '@bustle/shared';
import { z } from 'zod';
import {
  ACTIVE_STATES,
  inForce,
  PENDING_SENT_SQL,
  type StoredOption,
} from '../engine/monitor-store.ts';
import { STALE_AFTER_SECONDS } from '../feeds/poller.ts';
import { deviceIdOf } from './auth.ts';
import type { ApiDeps } from './deps.ts';

export interface TodayDeps extends ApiDeps {
  /** Latest Trip Updates feed from the poller; null if none received (or not polling). */
  currentTripUpdates: () => TripUpdatesFeed | null;
}

/** The planner's option as stored in commute_plans.plan (Temporal values serialised). */
interface StoredOptionJson {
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
  primary?: StoredOptionJson;
  backup?: { option: StoredOptionJson; minutesLate: number } | null;
  safe?: StoredOptionJson | null;
  walkInstead?: { minutes: number } | null;
  next?: StoredOptionJson[];
  lastBus?: StoredOptionJson;
}

const option = (o: StoredOptionJson): TodayOption => ({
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

/** Planner fields the monitor's parse keeps as stored strings (its options are loose objects). */
const PlannerFields = z.looseObject({
  kind: z.enum(['direct', 'transfer']),
  leaveAt: z.string(),
  doorArrivalAt: z.string(),
});

/** An option as parsed by the monitor's loader (Temporal values), in the API's shape. */
function parsedOption(o: StoredOption): TodayOption {
  const p = PlannerFields.parse(o);
  return {
    kind: p.kind,
    leave_at: p.leaveAt,
    door_arrival_at: p.doorArrivalAt,
    legs: o.legs.map((l) => ({
      trip_id: l.tripId,
      route_id: l.routeId,
      service_date: l.serviceDate.toString(),
      from_stop_id: l.fromStopId,
      to_stop_id: l.toStopId,
      depart_at: l.departAt.toString(),
      arrive_at: l.arriveAt.toString(),
    })),
  };
}

/** Phases the monitor reports on (PLANNED: not started; the plan alone is shown). */
const REPORTED_ROW_STATES: readonly string[] = [...ACTIVE_STATES, 'DONE', 'EXPIRED'];

/** The live data in force now, and why there is none (§5.5: same staleness rule as the poller). */
interface LiveNow {
  index: LiveIndex;
  asOf: string | null;
  reason: ScheduledReason;
}

function forecastOf(o: WatchOption, live: LiveNow): TodayForecast {
  const f = forecast(o, live.index);
  const times = {
    trip_id: o.legs[0]?.tripId ?? '',
    departs_at: f.departAt.toString(),
    leave_at: f.leaveAt.toString(),
    door_arrival_at: f.doorArrivalAt.toString(),
    problem: f.broken?.reason ?? null,
  };
  // `live` is true only when the first departure is a prediction from a fresh feed.
  return f.live
    ? { ...times, time_source: 'live', scheduled_reason: null }
    : { ...times, time_source: 'scheduled', scheduled_reason: live.reason };
}

interface Row {
  id: string;
  item_id: string;
  kind: 'outbound' | 'return';
  state: string;
  target_at: Date;
  leave_at: Date | null;
  plan: StoredPlan;
  monitor: unknown;
  pending_sent: boolean;
}

/** The monitor's view of an outbound commute it has started on; null otherwise. */
function monitorView(r: Row, live: () => LiveNow, now: Temporal.Instant): TodayMonitor | null {
  if (r.kind !== 'outbound' || !REPORTED_ROW_STATES.includes(r.state)) return null;
  // The state in force, resolving a pending intent exactly as the monitor's loader does.
  const { state, plan } = inForce(r);
  if (state.phase === 'PLANNED') return null;
  const l = live();
  return {
    phase: state.phase,
    told:
      state.told === null
        ? null
        : { leave_at: state.told.leaveAt.toString(), trip_id: state.told.tripId },
    primary: parsedOption(plan.primary),
    backup:
      plan.backup === null
        ? null
        : { option: parsedOption(plan.backup.option), minutes_late: plan.backup.minutesLate },
    forecast: {
      as_of: now.toString(),
      realtime_as_of: l.asOf,
      primary: forecastOf(plan.primary, l),
      backup: plan.backup === null ? null : forecastOf(plan.backup.option, l),
    },
  };
}

export function todayRoutes(app: FastifyInstance, deps: TodayDeps): void {
  let cache: { feed: TripUpdatesFeed; index: LiveIndex } | null = null;
  function liveNow(now: Temporal.Instant): LiveNow {
    const feed = deps.currentTripUpdates();
    if (feed === null) return { index: NO_LIVE, asOf: null, reason: 'feed_unavailable' };
    if (Math.floor(now.since(feed.timestamp).total('seconds')) > STALE_AFTER_SECONDS) {
      return { index: NO_LIVE, asOf: null, reason: 'feed_stale' };
    }
    if (cache?.feed !== feed) cache = { feed, index: indexLive(feed) };
    return { index: cache.index, asOf: feed.timestamp.toString(), reason: 'no_live_data' };
  }

  app.get('/v1/today', async (request) => {
    const now = deps.clock();
    const date = transitDate(now).toString();
    const res = await deps.pool.query<Row>(
      `select p.id, p.item_id, p.kind, p.state, p.target_at, p.leave_at, p.plan, p.monitor,
              ${PENDING_SENT_SQL} as pending_sent
         from commute_plans p
        where p.device_id = $1 and p.service_date = $2 order by p.target_at, p.kind`,
      [deviceIdOf(request), date],
    );
    // Indexed at most once per request, and only if some commute is being monitored.
    let live: LiveNow | null = null;
    const liveOnce = () => (live ??= liveNow(now));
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
        monitor: monitorView(r, liveOnce, now),
      })),
    });
  });
}
