// Loading and saving commutes for the live monitor (CLAUDE.md §5.3). Stored JSON is parsed,
// never cast (§8): the planner wrote it, but a bad row must fail loudly, not monitor nonsense.
//
// Resuming after a crash between send and save (DECISIONS 2026-11-25): before sending, the
// monitor writes the state it will move to into `monitor.pending`, beside the state still in
// force, with the message's (kind, sequence). On load, the pending state is taken only if
// notification_log holds that key, i.e. the send was attempted; otherwise it is ignored and the
// commute steps again from the state in force, so the alert is not lost.

import {
  INITIAL_STATE,
  type MessageKind,
  type MonitorState,
  type Watch,
  type WatchOption,
} from '@busward/gtfs/monitor';
import { localTimeToPlanSecs } from '@busward/gtfs/plan';
import type { TripPosition } from '@busward/gtfs/position';
import type { ReturnWatch } from '@busward/gtfs/return-alert';
import { serviceTimeToInstant, transitDate } from '@busward/shared';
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
  told: z
    .object({
      leaveAt: instant,
      tripId: z.string(),
      // Absent in states saved before the told departure was kept (Q36, 2026-12-03).
      departAt: instant.nullable().default(null),
      // Absent in states saved before positions existed (2026-12-07), and when not from one.
      positionWalkMin: z.number().nullable().default(null),
      // Absent in states saved before the weather buffer existed (2026-12-08), null without one.
      weather: z
        .object({
          precip: z.enum(['rain', 'snow', 'freezing']),
          homeMin: z.number().int().nonnegative(),
          campusMin: z.number().int().nonnegative(),
        })
        .nullable()
        .default(null),
    })
    .nullable(),
  // Absent in states saved before the two-poll confirmation existed.
  confirming: z.string().nullable().default(null),
});

const Pending = z.object({
  kind: Kinds.keyof(),
  sequence: z.number().int(),
  state: StoredState,
  plan: StoredPlan,
});

const WithPending = z.object({ pending: Pending });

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
  /** The row's state column as loaded (the lock's other half; `state` may be ahead of it). */
  rowPhase: string;
  /** True when `state` and `plan` come from a pending intent whose send was attempted. */
  resumed: boolean;
  buildingCode: string;
  headsUpMin: number;
  quietHours: { startSecs: number; endSecs: number } | null;
  /** The latest position the phone sent for this commute (trip_positions), if any. */
  position: TripPosition | null;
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
  pending_sent: boolean;
  pos_lat: number | null;
  pos_lon: number | null;
  pos_accuracy_m: number | null;
  pos_recorded_at: Date | null;
}

/** SQL: true when the pending intent of `commute_plans p` was sent (its log key exists). */
export const PENDING_SENT_SQL = `exists (select 1 from notification_log n
                  where n.plan_id = p.id and n.kind = p.monitor #>> '{pending,kind}'
                    and n.sequence = (p.monitor #>> '{pending,sequence}')::int)`;

const SELECT = `
  select p.id, p.device_id, p.service_date::text as service_date, p.state, p.plan, p.monitor,
         p.updated_at::text as updated_at, i.start_secs, i.building_code,
         s.heads_up_min, s.quiet_start_secs, s.quiet_end_secs,
         ${PENDING_SENT_SQL} as pending_sent,
         tp.lat as pos_lat, tp.lon as pos_lon, tp.accuracy_m as pos_accuracy_m,
         tp.recorded_at as pos_recorded_at
    from commute_plans p
    join schedule_items i on i.id = p.item_id
    join settings s on s.device_id = p.device_id
    left join trip_positions tp on tp.plan_id = p.id`;

/**
 * The state in force and the plan it watches, from a commute row: a pending intent counts only
 * if its send was attempted (`pending_sent`, from PENDING_SENT_SQL). Also read by GET /v1/today.
 */
export function inForce(r: {
  state: string;
  plan: unknown;
  monitor: unknown;
  pending_sent: boolean;
}): { state: MonitorState; plan: z.infer<typeof StoredPlan>; resumed: boolean } {
  const pending = r.pending_sent ? WithPending.parse(r.monitor).pending : null;
  const plan = pending?.plan ?? StoredPlan.parse(r.plan);
  const state =
    pending?.state ??
    (r.monitor === null
      ? { ...INITIAL_STATE, phase: StoredState.shape.phase.parse(r.state) }
      : StoredState.parse(r.monitor));
  return { state, plan, resumed: pending !== null };
}

function toCommute(r: Row): MonitoredCommute {
  const serviceDate = Temporal.PlainDate.from(r.service_date);
  const { state, plan, resumed } = inForce(r);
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
    rowPhase: r.state,
    resumed,
    buildingCode: r.building_code,
    headsUpMin: r.heads_up_min,
    quietHours:
      r.quiet_start_secs === null || r.quiet_end_secs === null
        ? null
        : { startSecs: r.quiet_start_secs, endSecs: r.quiet_end_secs },
    position:
      r.pos_lat === null ||
      r.pos_lon === null ||
      r.pos_accuracy_m === null ||
      r.pos_recorded_at === null
        ? null
        : {
            lat: r.pos_lat,
            lon: r.pos_lon,
            accuracyM: r.pos_accuracy_m,
            recordedAt: Temporal.Instant.fromEpochMilliseconds(r.pos_recorded_at.getTime()),
          },
  };
}

/**
 * Delete the trip positions of commutes whose trip is over (CLAUDE.md §10.5: location only
 * inside the trip window): the commute is no longer one the monitor acts on (DONE, EXPIRED,
 * SKIPPED, NO_ROUTE…), or the planned arrival has passed. Returns the number deleted.
 */
export async function deleteEndedPositions(
  db: pg.Pool | pg.PoolClient,
  now: Temporal.Instant,
): Promise<number> {
  const res = await db.query(
    `delete from trip_positions t using commute_plans p
      where p.id = t.plan_id
        and (p.kind <> 'outbound' or p.state <> all($1::text[])
             or (p.plan #>> '{primary,doorArrivalAt}')::timestamptz < $2)`,
    [ACTIVE_STATES, now.toString()],
  );
  return res.rowCount ?? 0;
}

/**
 * Forget the walk from the phone (`told.positionWalkMin`) once a trip is over: with the stop it
 * says how far away the student was (security review F10). While the monitor still acts on the
 * commute the walk is needed (position.ts), so only finished ones are cleared, and any too old
 * for loadDue. The time the student was told stays, for "Was this alert right?". Looks at trips
 * of the last `days` days, by the leave_at index. Returns the number cleared.
 */
export async function clearEndedWalks(
  db: pg.Pool | pg.PoolClient,
  now: Temporal.Instant,
  days = 2,
): Promise<number> {
  const res = await db.query(
    `update commute_plans
        set monitor = monitor #- '{told,positionWalkMin}'
                              #- '{pending,state,told,positionWalkMin}'
      where leave_at >= $1 and (state <> all($2::text[]) or service_date < $3)
        and (monitor #>> '{told,positionWalkMin}' is not null
             or monitor #>> '{pending,state,told,positionWalkMin}' is not null)`,
    [
      now.subtract({ hours: 24 * days }).toString(),
      ACTIVE_STATES,
      transitDate(now).subtract({ days: 1 }).toString(),
    ],
  );
  return res.rowCount ?? 0;
}

/** Told of a stored commute that could not be read; it is left out of the loader's answer. */
export type OnUnreadable = (planId: string, err: unknown) => void;

/**
 * Parse each row on its own: one unreadable plan costs that commute, not every student's alerts
 * (security review F6).
 */
export function readEach<R extends { id: string }, T>(
  rows: readonly R[],
  read: (row: R) => T,
  onUnreadable: OnUnreadable,
): T[] {
  return rows.flatMap((r) => {
    try {
      return [read(r)];
    } catch (err) {
      onUnreadable(r.id, err);
      return [];
    }
  });
}

/** Outbound commutes to step now: active, and leaving within LOAD_AHEAD_MIN (or overdue). */
export async function loadDue(
  db: pg.Pool | pg.PoolClient,
  now: Temporal.Instant,
  onUnreadable: OnUnreadable,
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
  return readEach(res.rows, toCommute, onUnreadable);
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

/** The stored plan with the monitor's watch written back into it. */
function planFor(c: MonitoredCommute, watch: Watch) {
  const switched = watch.primary !== c.watch.primary || watch.backup !== c.watch.backup;
  return switched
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
}

/**
 * Before sending a message: record the state the commute moves to once it is sent, keeping
 * the state in force. Returns the row's new updated_at (the lock for the save after sending),
 * or null when someone else changed the row first: then nothing is sent; the next tick retries.
 */
export async function saveIntent(
  db: pg.Pool | pg.PoolClient,
  c: MonitoredCommute,
  message: { kind: MessageKind; sequence: number },
  state: MonitorState,
  watch: Watch,
  now: Temporal.Instant,
): Promise<string | null> {
  const pending = { ...message, state, plan: planFor(c, watch) };
  const res = await db.query<{ updated_at: string }>(
    `update commute_plans set monitor = $3, updated_at = $4
      where id = $1 and updated_at = $2::timestamptz and state = $5
      returning updated_at::text as updated_at`,
    [c.id, c.updatedAt, JSON.stringify({ ...c.state, pending }), now.toString(), c.rowPhase],
  );
  return res.rows[0]?.updated_at ?? null;
}

/**
 * Save the monitor's result if the row is unchanged since it was loaded (or since its intent).
 * Clears any pending intent. Returns false when someone else (planner, another request)
 * changed it first; the next tick tries again.
 */
export async function save(
  db: pg.Pool | pg.PoolClient,
  c: MonitoredCommute,
  state: MonitorState,
  watch: Watch,
  now: Temporal.Instant,
): Promise<boolean> {
  const plan = planFor(c, watch);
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
      c.rowPhase,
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
  onUnreadable: OnUnreadable,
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
  const read = (r: (typeof res.rows)[number]) => ({
    id: r.id,
    deviceId: r.device_id,
    serviceDate: Temporal.PlainDate.from(r.service_date),
    watch: StoredReturn.parse(r.plan),
    updatedAt: r.updated_at,
    quietHours:
      r.quiet_start_secs === null || r.quiet_end_secs === null
        ? null
        : { startSecs: r.quiet_start_secs, endSecs: r.quiet_end_secs },
  });
  return readEach(res.rows, read, onUnreadable);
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
