import type { FastifyInstance } from 'fastify';
import { indexLive, NO_LIVE, type LiveIndex } from '@busward/gtfs/live';
import { forecast, type WatchOption } from '@busward/gtfs/monitor';
import { effectiveWatch, positionWalkMin, type PositionContext } from '@busward/gtfs/position';
import type { TripUpdatesFeed } from '@busward/gtfs/rt';
import { bufferedWatch, commuteBuffer, type WeatherForecast } from '@busward/gtfs/weather';
import {
  TodayResponse,
  transitDate,
  type ScheduledReason,
  type TodayForecast,
  type TodayMonitor,
  type TodayOption,
  type TodayWeather,
} from '@busward/shared';
import { z } from 'zod';
import {
  ACTIVE_STATES,
  inForce,
  PENDING_SENT_SQL,
  type StoredOption,
} from '../engine/monitor-store.ts';
import type { CampusStops } from '../engine/campus-stops.ts';
import type { Timetables } from '../engine/timetables.ts';
import { STALE_AFTER_SECONDS } from '../feeds/poller.ts';
import { deviceIdOf } from './auth.ts';
import type { ApiDeps } from './deps.ts';
import { addReliability } from './reliability.ts';

export interface TodayDeps extends ApiDeps {
  /** Latest Trip Updates feed from the poller; null if none received (or not polling). */
  currentTripUpdates: () => TripUpdatesFeed | null;
  /** For stop positions, to turn a trip position into a walk (gtfs/position.ts). */
  timetables: Timetables;
  /** Which buildings a founder has checked, for `campus_data`; omitted: none. */
  campusStops?: Pick<CampusStops, 'isVerified'> | undefined;
  /** The usable London forecast (feeds/weather.ts), as the monitor sees it; omitted: none. */
  currentWeather?: (() => WeatherForecast | null) | undefined;
}

type Commute = TodayResponse['commutes'][number];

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
export interface LiveNow {
  index: LiveIndex;
  asOf: string | null;
  reason: ScheduledReason;
}

export function forecastOf(o: WatchOption, live: LiveNow): TodayForecast {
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
  feed_version_id: number;
  class_start_secs: number;
  building_code: string;
  monitor: unknown;
  pending_sent: boolean;
  pos_lat: number | null;
  pos_lon: number | null;
  pos_accuracy_m: number | null;
  pos_recorded_at: Date | null;
}

/** The commute's stored trip position, if any. */
function positionOf(r: Row): PositionContext['position'] {
  if (
    r.pos_lat === null ||
    r.pos_lon === null ||
    r.pos_accuracy_m === null ||
    r.pos_recorded_at === null
  ) {
    return null;
  }
  return {
    lat: r.pos_lat,
    lon: r.pos_lon,
    accuracyM: r.pos_accuracy_m,
    recordedAt: Temporal.Instant.fromEpochMilliseconds(r.pos_recorded_at.getTime()),
  };
}

type StopAt = PositionContext['stopAt'];

interface MonitorView {
  view: TodayMonitor | null;
  positionWalkMin: number | null;
  weather: TodayWeather | null;
}

/**
 * The monitor's view of an outbound commute it has started on, null otherwise; the walk from
 * the student's fresh position to the boarding stop, null without one; and the weather buffer
 * the monitor's next tick uses, null without one or before monitoring starts.
 */
function monitorView(
  r: Row,
  live: () => LiveNow,
  now: Temporal.Instant,
  stopAt: StopAt | null,
  weather: WeatherForecast | null,
): MonitorView {
  if (r.kind !== 'outbound' || !REPORTED_ROW_STATES.includes(r.state)) {
    return { view: null, positionWalkMin: null, weather: null };
  }
  // The state in force, resolving a pending intent exactly as the monitor's loader does.
  const { state, plan } = inForce(r);
  const l = live();
  const position = positionOf(r);
  const ctx: PositionContext | null =
    position === null || stopAt === null ? null : { position, stopAt };
  const watch = { primary: plan.primary, backup: plan.backup?.option ?? null };
  const positionWalk = ctx === null ? null : positionWalkMin(ctx, watch, now, l.index);
  if (state.phase === 'PLANNED') {
    return { view: null, positionWalkMin: positionWalk, weather: null };
  }
  // The walks the monitor's next tick uses: with the weather buffer (gtfs/weather.ts), and from
  // the position where one applies.
  const buffer = commuteBuffer(state, watch, weather, l.index, now);
  const buffered = bufferedWatch(watch, buffer);
  const used = ctx === null ? buffered : effectiveWatch(state, buffered, ctx, now, l.index);
  return {
    positionWalkMin: positionWalk,
    weather:
      buffer === null
        ? null
        : { precip: buffer.precip, extra_min: buffer.homeMin + buffer.campusMin },
    view: {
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
        primary: forecastOf(used.primary, l),
        backup: used.backup === null ? null : forecastOf(used.backup, l),
      },
    },
  };
}

/**
 * The live data in force at `now` (§5.5: the poller's staleness rule), indexed once per feed.
 * Also used by POST /v1/schedule-items/:id/next-trip.
 */
export function liveSource(
  currentTripUpdates: () => TripUpdatesFeed | null,
): (now: Temporal.Instant) => LiveNow {
  let cache: { feed: TripUpdatesFeed; index: LiveIndex } | null = null;
  return (now) => {
    const feed = currentTripUpdates();
    if (feed === null) return { index: NO_LIVE, asOf: null, reason: 'feed_unavailable' };
    if (Math.floor(now.since(feed.timestamp).total('seconds')) > STALE_AFTER_SECONDS) {
      return { index: NO_LIVE, asOf: null, reason: 'feed_stale' };
    }
    if (cache?.feed !== feed) cache = { feed, index: indexLive(feed) };
    return { index: cache.index, asOf: feed.timestamp.toString(), reason: 'no_live_data' };
  };
}

/** "verified" only when every building in these commutes is one a founder has checked. */
function campusDataOf(
  rows: readonly Row[],
  campusStops: TodayDeps['campusStops'],
): TodayResponse['campus_data'] {
  return rows.every((r) => campusStops?.isVerified(r.building_code) ?? false)
    ? 'verified'
    : 'stand_in';
}

export function todayRoutes(app: FastifyInstance, deps: TodayDeps): void {
  const liveNow = liveSource(deps.currentTripUpdates);

  app.get('/v1/today', async (request) => {
    const now = deps.clock();
    const date = transitDate(now).toString();
    const res = await deps.pool.query<Row>(
      `select p.id, p.item_id, p.kind, p.state, p.target_at, p.leave_at, p.plan, p.monitor,
              p.feed_version_id, i.start_secs as class_start_secs, i.building_code,
              ${PENDING_SENT_SQL} as pending_sent,
              tp.lat as pos_lat, tp.lon as pos_lon, tp.accuracy_m as pos_accuracy_m,
              tp.recorded_at as pos_recorded_at
         from commute_plans p
         join schedule_items i on i.id = p.item_id
         left join trip_positions tp on tp.plan_id = p.id
        where p.device_id = $1 and p.service_date = $2 order by p.target_at, p.kind`,
      [deviceIdOf(request), date],
    );
    const weather = deps.currentWeather?.() ?? null;
    // Indexed at most once per request, and only if some commute is being monitored.
    let live: LiveNow | null = null;
    const liveOnce = () => (live ??= liveNow(now));
    const iso = (d: Date) => Temporal.Instant.fromEpochMilliseconds(d.getTime()).toString();
    // Stop positions only when some commute has a trip position (the index is cached).
    let stopAt: StopAt | null = null;
    if (res.rows.some((r) => r.pos_lat !== null)) {
      const stops = (await deps.timetables.forDate(transitDate(now)))?.timetable.index.stops;
      if (stops !== undefined) stopAt = (id) => stops.get(id);
    }
    const sources = res.rows.map((r) => {
      const m = monitorView(r, liveOnce, now, stopAt, weather);
      const commute: Commute = {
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
        monitor: m.view,
        position_walk_min: m.positionWalkMin,
        weather: m.weather,
      };
      return { commute, feedVersionId: r.feed_version_id, classStartSecs: r.class_start_secs };
    });
    await addReliability(deps.pool, date, sources, request.log);
    return TodayResponse.parse({
      date,
      times: 'scheduled',
      campus_data: campusDataOf(res.rows, deps.campusStops),
      commutes: sources.map((s) => s.commute),
    });
  });
}
