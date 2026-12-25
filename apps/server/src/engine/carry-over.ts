// A new static feed version came into force (CLAUDE.md §4.1): every trip_id changed. Commutes not
// yet monitored are re-planned (planner.ts); one the monitor has started on keeps its buses, so
// its stored trip_ids are translated here to the same buses in the new version. Without this the
// live feed, which carries the new ids, would no longer match it.
//
// Only trip_ids and stop_sequences change, never times, stops or what the student was told, so
// the swap itself sends nothing. All or nothing per commute: if any leg has no match or several,
// the commute stays as it is and runs on the timetable, labelled as such (§5.5).

import type { Timetable } from '@busward/gtfs/timetable';
import { sameRides, type RideIn } from '@busward/gtfs/same-ride';
import { transitDate, type Clock } from '@busward/shared';
import type pg from 'pg';
import { z } from 'zod';
import type { Timetables } from './timetables.ts';

// Loose: everything not named here is written back as stored.
const Leg = z.looseObject({
  tripId: z.string(),
  routeId: z.string(),
  serviceDate: z.string(),
  fromStopId: z.string(),
  toStopId: z.string(),
  fromSeq: z.number().int(),
  toSeq: z.number().int(),
  departAt: z.string(),
  arriveAt: z.string(),
});
type Leg = z.infer<typeof Leg>;
const Option = z.looseObject({ legs: z.array(Leg).min(1) });
type Option = z.infer<typeof Option>;
/** An outbound plan (primary, backup, safe) or a return one (next, lastBus). */
const Plan = z.looseObject({
  primary: Option.optional(),
  backup: z.looseObject({ option: Option }).nullable().optional(),
  safe: Option.nullable().optional(),
  next: z.array(Option).optional(),
  lastBus: Option.optional(),
});
type Plan = z.infer<typeof Plan>;
const State = z.looseObject({
  told: z.looseObject({ tripId: z.string() }).nullable().optional(),
  confirming: z.string().nullable().optional(),
});
type State = z.infer<typeof State>;
/** `commute_plans.monitor`: the state in force, and an intent with its own state and plan. */
const Monitor = State.extend({ pending: z.looseObject({ state: State, plan: Plan }).optional() });
type Monitor = z.infer<typeof Monitor>;

const optionsOf = (p: Plan): Option[] =>
  [p.primary, p.backup?.option, p.safe, ...(p.next ?? []), p.lastBus].filter((o) => o != null);

/** Each stored leg's ride in `tt`; null unless every leg has exactly one. */
function matchLegs(tt: Timetable, legs: readonly Leg[]): Map<Leg, RideIn> | null {
  const out = new Map<Leg, RideIn>();
  for (const l of legs) {
    const [ride, ...others] = sameRides(tt, {
      routeId: l.routeId,
      serviceDate: Temporal.PlainDate.from(l.serviceDate),
      fromStopId: l.fromStopId,
      toStopId: l.toStopId,
      departAt: Temporal.Instant.from(l.departAt),
      arriveAt: Temporal.Instant.from(l.arriveAt),
    });
    if (ride === undefined || others.length > 0) return null;
    out.set(l, ride);
  }
  return out;
}

/** Old trip_id → new; null unless it is one to one (the monitor compares buses by trip_id). */
function tripIds(rides: ReadonlyMap<Leg, RideIn>): Map<string, string> | null {
  const ids = new Map<string, string>();
  for (const [leg, ride] of rides) {
    if ((ids.get(leg.tripId) ?? ride.tripId) !== ride.tripId) return null;
    ids.set(leg.tripId, ride.tripId);
  }
  return new Set(ids.values()).size === ids.size ? ids : null;
}

/**
 * A stored plan and monitor value with `tt`'s trip_ids, or null to leave the commute alone. The
 * state in force, what the student was told and a pending intent all move together.
 */
export function translate(
  tt: Timetable,
  stored: { plan: unknown; monitor: unknown },
): { plan: Plan; monitor: Monitor | null } | null {
  const plan = Plan.parse(stored.plan);
  const monitor = stored.monitor === null ? null : Monitor.parse(stored.monitor);
  const pending = monitor?.pending;
  const options = [...optionsOf(plan), ...(pending === undefined ? [] : optionsOf(pending.plan))];
  const rides = matchLegs(
    tt,
    options.flatMap((o) => o.legs),
  );
  const ids = rides && tripIds(rides);
  if (rides === null || ids === null) return null;

  // The student may have been told a bus that is in neither plan any more (a switch held back by
  // quiet hours). Its old id still differs from every bus here, which is all the monitor asks,
  // unless the new version happens to reuse it.
  const reused = new Set(ids.values());
  const states = [monitor, pending?.state].filter((s) => s != null);
  const unknown = states
    .flatMap((s) => [s.told?.tripId, s.confirming])
    .filter((id) => id != null && !ids.has(id));
  if (unknown.some((id) => id != null && reused.has(id))) return null;

  const id = (old: string) => ids.get(old) ?? old;
  const option = (o: Option): Option => ({
    ...o,
    legs: o.legs.map((l) => ({ ...l, ...rides.get(l) })),
  });
  const planIn = (p: Plan): Plan => ({
    ...p,
    ...(p.primary && { primary: option(p.primary) }),
    ...(p.backup && { backup: { ...p.backup, option: option(p.backup.option) } }),
    ...(p.safe && { safe: option(p.safe) }),
    ...(p.next && { next: p.next.map(option) }),
    ...(p.lastBus && { lastBus: option(p.lastBus) }),
  });
  const stateIn = <S extends State>(s: S): S => ({
    ...s,
    ...(s.told && { told: { ...s.told, tripId: id(s.told.tripId) } }),
    ...(s.confirming != null && { confirming: id(s.confirming) }),
  });
  return {
    plan: planIn(plan),
    monitor: monitor && {
      ...stateIn(monitor),
      ...(pending && {
        pending: { ...pending, state: stateIn(pending.state), plan: planIn(pending.plan) },
      }),
    },
  };
}

export interface CarryOverDeps {
  pool: pg.Pool;
  timetables: Timetables;
  clock: Clock;
  log: { info(obj: object, msg: string): void; error(obj: object, msg: string): void };
}

export interface CarryOverResult {
  /** Now on the new version's trip_ids. */
  carried: number;
  /** Left on the old ones: some leg had no match, or more than one. */
  left: number;
  failed: number;
}

/** States planning no longer replaces but alerts, the map or the last-bus warning still read. */
const STARTED = ['MONITORING', 'HEADS_UP_SENT', 'REPLANNED', 'LEAVE_SENT', 'DONE', 'EXPIRED'];
/** The monitor saves a commute at most every 30 s, so losing the row to it twice is unusual. */
const ATTEMPTS = 3;

/**
 * Run when the version in force changes, before re-planning. Also takes a commute still PLANNED
 * whose first alert is being sent: its pending intent holds a plan re-planning does not touch.
 */
export async function carryOverCommutes(deps: CarryOverDeps): Promise<CarryOverResult> {
  const today = transitDate(deps.clock());
  const due = await deps.pool.query<{ id: string; service_date: string }>(
    `select id, service_date::text as service_date from commute_plans
      where service_date >= $1 and (state = any($2::text[]) or monitor ? 'pending')`,
    [today.subtract({ days: 1 }).toString(), STARTED],
  );
  const result: CarryOverResult = { carried: 0, left: 0, failed: 0 };
  for (const { id, service_date } of due.rows) {
    try {
      const done = await carryOver(deps, id, Temporal.PlainDate.from(service_date));
      if (done !== null) result[done]++;
    } catch (err) {
      result.failed++;
      // The id only; never schedule contents (§8). The others still move.
      deps.log.error({ err, planId: id }, 'feed swap: moving a commute failed');
    }
  }
  deps.log.info({ ...result }, 'feed swap: commutes moved to the new trip ids');
  return result;
}

/** One commute; null when there is nothing to do (already on the version for its date). */
async function carryOver(
  deps: CarryOverDeps,
  id: string,
  date: Temporal.PlainDate,
): Promise<'carried' | 'left' | null> {
  const day = await deps.timetables.forDate(date);
  if (day === null) return 'left';
  for (let i = 0; i < ATTEMPTS; i++) {
    const res = await deps.pool.query<{
      state: string;
      plan: unknown;
      monitor: unknown;
      updated_at: string;
    }>(
      `select state, plan, monitor, updated_at::text as updated_at from commute_plans
        where id = $1 and feed_version_id is distinct from $2`,
      [id, day.version.id],
    );
    const row = res.rows[0];
    if (row === undefined) return null;
    const moved = translate(day.timetable, row);
    if (moved === null) return 'left';
    // The monitor's optimistic lock (monitor-store.ts): only the row as read is replaced. If the
    // monitor is mid-send, its own save then conflicts and the next tick resumes
    // from the pending intent, by now translated.
    const saved = await deps.pool.query(
      `update commute_plans set plan = $3, monitor = $4, feed_version_id = $5, updated_at = $6
        where id = $1 and updated_at = $2::timestamptz and state = $7`,
      [
        id,
        row.updated_at,
        JSON.stringify(moved.plan),
        moved.monitor === null ? null : JSON.stringify(moved.monitor),
        day.version.id,
        deps.clock().toString(),
        row.state,
      ],
    );
    if (saved.rowCount === 1) return 'carried';
  }
  throw new Error(`the commute kept changing (${String(ATTEMPTS)} attempts)`);
}
