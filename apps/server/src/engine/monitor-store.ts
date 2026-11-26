// Loading and saving commutes for the live monitor (CLAUDE.md §5.3). Stored JSON is parsed,
// never cast (§8): the planner wrote it, but a bad row must fail loudly, not monitor nonsense.

import {
  INITIAL_STATE,
  type MonitorState,
  type Watch,
  type WatchOption,
} from '@bustle/gtfs/monitor';
import { localTimeToPlanSecs } from '@bustle/gtfs/plan';
import type { ReturnWatch } from '@bustle/gtfs/return-alert';
import { serviceTimeToInstant } from '@bustle/shared';
import type pg from 'pg';
import { z } from 'zod';

/** States the monitor still acts on. */
export const ACTIVE_STATES = [
  'PLANNED',
  'MONITORING',
  'HEADS_UP_SENT',
  'REPLANNED',
  'LEAVE_SENT',
] as const;
/** Load commutes whose planned leave time is within this window (monitoring starts at 60 min). */
export const LOAD_AHEAD_MIN = 75;

const instant = z.string().transform((s) => Temporal.Instant.from(s));
const plainDate = z.string().transform((s) => Temporal.PlainDate.from(s));

const Leg = z.looseObject({
  tripId: z.string(),
  routeId: z.string(),
  serviceDate: plainDate,
  fromStopId: z.string(),
  toStopId: z.string(),
  fromSeq: z.number().int(),
  toSeq: z.number().int(),
  departAt: instant,
  arriveAt: instant,
});
const StopWalk = z.looseObject({ stopId: z.string(), walkMin: z.number() });
/** The planner's PlannedOption as stored; unknown fields are kept so the row round-trips. */
const Option = z.looseObject({ legs: z.array(Leg).min(1), from: StopWalk, to: StopWalk });
const StoredPlan = z.looseObject({
  primary: Option,
  backup: z.looseObject({ option: Option, minutesLate: z.number() }).nullable(),
});
export type StoredOption = z.infer<typeof Option>;

const Kinds = z.object({
  heads_up: z.number().int(),
  leave_now: z.number().int(),
  update: z.number().int(),
  no_route: z.number().int(),
});
const StoredState = z.object({
  phase: z.enum([
    'PLANNED',
    'MONITORING',
    'HEADS_UP_SENT',
    'REPLANNED',
    'LEAVE_SENT',
    'DONE',
    'EXPIRED',
  ]),
  sent: z.number().int(),
  counts: Kinds,
  told: z.object({ leaveAt: instant, tripId: z.string() }).nullable(),
});

/** A stored `commute_plans.monitor` value, parsed (also used by the replay harness). */
export const parseMonitorState = (raw: unknown): MonitorState => StoredState.parse(raw);
/** A stored option (the plan's primary, or its backup's option), parsed. */
export const parseStoredOption = (raw: unknown): StoredOption => Option.parse(raw);

export interface MonitoredCommute {
  id: string;
  deviceId: string;
  serviceDate: Temporal.PlainDate;
  /** The whole stored plan (kept for writing back). */
  plan: z.infer<typeof StoredPlan>;
  watch: Watch;
  state: MonitorState;
  /** Optimistic lock: the row is only updated if it is unchanged since loaded. */
  updatedAt: string;
  buildingCode: string;
  headsUpMin: number;
  quietHours: { startSecs: number; endSecs: number } | null;
}

interface Row {
  id: string;
  device_id: string;
  service_date: string;
  state: string;
  plan: unknown;
  monitor: unknown;
  updated_at: string;
  start_secs: number;
  building_code: string;
  heads_up_min: number;
  quiet_start_secs: number | null;
  quiet_end_secs: number | null;
}

const SELECT = `
  select p.id, p.device_id, p.service_date::text as service_date, p.state, p.plan, p.monitor,
         p.updated_at::text as updated_at, i.start_secs, i.building_code,
         s.heads_up_min, s.quiet_start_secs, s.quiet_end_secs
    from commute_plans p
    join schedule_items i on i.id = p.item_id
    join settings s on s.device_id = p.device_id`;

function toCommute(r: Row): MonitoredCommute {
  const serviceDate = Temporal.PlainDate.from(r.service_date);
  const plan = StoredPlan.parse(r.plan);
  const state =
    r.monitor === null
      ? { ...INITIAL_STATE, phase: StoredState.shape.phase.parse(r.state) }
      : StoredState.parse(r.monitor);
  return {
    id: r.id,
    deviceId: r.device_id,
    serviceDate,
    plan,
    watch: {
      primary: plan.primary,
      backup: plan.backup?.option ?? null,
      classStartAt: serviceTimeToInstant(
        serviceDate,
        localTimeToPlanSecs(serviceDate, r.start_secs),
      ),
    },
    state,
    updatedAt: r.updated_at,
    buildingCode: r.building_code,
    headsUpMin: r.heads_up_min,
    quietHours:
      r.quiet_start_secs === null || r.quiet_end_secs === null
        ? null
        : { startSecs: r.quiet_start_secs, endSecs: r.quiet_end_secs },
  };
}

/** Outbound commutes to step now: active, and leaving within LOAD_AHEAD_MIN (or overdue). */
export async function loadDue(
  db: pg.Pool | pg.PoolClient,
  now: Temporal.Instant,
): Promise<MonitoredCommute[]> {
  const today = now.toZonedDateTimeISO('America/Toronto').toPlainDate();
  const res = await db.query<Row>(
    `${SELECT}
      where p.kind = 'outbound' and p.state = any($1::text[])
        and p.leave_at <= $2 and p.service_date >= $3
      order by p.leave_at`,
    [
      ACTIVE_STATES,
      now.add({ minutes: LOAD_AHEAD_MIN }).toString(),
      today.subtract({ days: 1 }).toString(),
    ],
  );
  return res.rows.map(toCommute);
}

/** One outbound commute of this device, or null (another device's plan looks the same). */
export async function loadOne(
  db: pg.Pool | pg.PoolClient,
  deviceId: string,
  planId: string,
): Promise<MonitoredCommute | null> {
  const res = await db.query<Row>(
    `${SELECT} where p.id = $1 and p.device_id = $2 and p.kind = 'outbound'
        and p.state <> 'NO_ROUTE' and p.state <> 'SKIPPED'`,
    [planId, deviceId],
  );
  const r = res.rows[0];
  return r === undefined ? null : toCommute(r);
}

/** Scheduled time to leave home for an option (the planner's leaveAt: departure − walk). */
const scheduledLeave = (o: WatchOption) =>
  (o.legs[0]?.departAt ?? Temporal.Instant.fromEpochMilliseconds(0)).subtract({
    minutes: o.from.walkMin,
  });

/** Minutes after the class start the option arrives, rounded up; 0 if in time (as the planner). */
function minutesLate(o: WatchOption, classStartAt: Temporal.Instant): number {
  const last = o.legs[o.legs.length - 1];
  if (last === undefined) return 0;
  const door = last.arriveAt.add({ minutes: o.to.walkMin });
  return Math.max(0, Math.ceil(door.since(classStartAt).total('minutes')));
}

/**
 * Save the monitor's result if the row is unchanged since it was loaded. Returns false when
 * someone else (planner, another request) changed it first; the next tick tries again.
 */
export async function save(
  db: pg.Pool | pg.PoolClient,
  c: MonitoredCommute,
  state: MonitorState,
  watch: Watch,
  now: Temporal.Instant,
): Promise<boolean> {
  const switched = watch.primary !== c.watch.primary || watch.backup !== c.watch.backup;
  const plan = switched
    ? {
        ...c.plan,
        primary: watch.primary,
        backup:
          watch.backup === null
            ? null
            : { option: watch.backup, minutesLate: minutesLate(watch.backup, watch.classStartAt) },
        // The old "safe" option was earlier than the old primary: no use any more.
        safe: null,
      }
    : c.plan;
  const res = await db.query(
    `update commute_plans
        set state = $3, monitor = $4, plan = $5, leave_at = $6, updated_at = $7
      where id = $1 and updated_at = $2::timestamptz and state = $8`,
    [
      c.id,
      c.updatedAt,
      state.phase,
      JSON.stringify(state),
      JSON.stringify(plan),
      scheduledLeave(watch.primary).toString(),
      now.toString(),
      // Also on the state read, so a skip (SKIPPED) is never overwritten, even within one tick.
      c.state.phase,
    ],
  );
  return res.rowCount === 1;
}

// ---- Trip home (§2.4 #6): one digest per return commute, sent before the last class ends.

/** Load return commutes whose class ends within this window (the digest goes 10 min before). */
export const RETURN_LOAD_AHEAD_MIN = 15;

const StoredReturn = z.looseObject({
  readyAt: instant,
  next: z.array(Option),
  lastBus: Option,
});

export interface ReturnCommute {
  id: string;
  deviceId: string;
  serviceDate: Temporal.PlainDate;
  watch: ReturnWatch;
  updatedAt: string;
  quietHours: { startSecs: number; endSecs: number } | null;
}

/** Planned return commutes whose class ends within RETURN_LOAD_AHEAD_MIN (or already ended). */
export async function loadDueReturns(
  db: pg.Pool | pg.PoolClient,
  now: Temporal.Instant,
): Promise<ReturnCommute[]> {
  const today = now.toZonedDateTimeISO('America/Toronto').toPlainDate();
  const res = await db.query<{
    id: string;
    device_id: string;
    service_date: string;
    plan: unknown;
    updated_at: string;
    quiet_start_secs: number | null;
    quiet_end_secs: number | null;
  }>(
    `select p.id, p.device_id, p.service_date::text as service_date, p.plan,
            p.updated_at::text as updated_at, s.quiet_start_secs, s.quiet_end_secs
       from commute_plans p join settings s on s.device_id = p.device_id
      where p.kind = 'return' and p.state = 'PLANNED'
        and p.target_at <= $1 and p.service_date >= $2
      order by p.target_at`,
    [
      now.add({ minutes: RETURN_LOAD_AHEAD_MIN }).toString(),
      today.subtract({ days: 1 }).toString(),
    ],
  );
  return res.rows.map((r) => ({
    id: r.id,
    deviceId: r.device_id,
    serviceDate: Temporal.PlainDate.from(r.service_date),
    watch: StoredReturn.parse(r.plan),
    updatedAt: r.updated_at,
    quietHours:
      r.quiet_start_secs === null || r.quiet_end_secs === null
        ? null
        : { startSecs: r.quiet_start_secs, endSecs: r.quiet_end_secs },
  }));
}

/** Mark a return commute DONE or EXPIRED, if unchanged since loaded. */
export async function saveReturn(
  db: pg.Pool | pg.PoolClient,
  c: ReturnCommute,
  phase: 'DONE' | 'EXPIRED',
  now: Temporal.Instant,
): Promise<boolean> {
  const res = await db.query(
    `update commute_plans set state = $3, monitor = $4, updated_at = $5
      where id = $1 and updated_at = $2::timestamptz and state = 'PLANNED'`,
    [c.id, c.updatedAt, phase, JSON.stringify({ phase }), now.toString()],
  );
  return res.rowCount === 1;
}
