// Plan one device's commutes for one service date and store them (CLAUDE.md §5.2 step 7).
// Re-planning updates rows in place (stable ids) and only touches PLANNED / NO_ROUTE rows, so a
// commute already being monitored (M5) is never overwritten. A SKIPPED row is never updated;
// it is deleted once the planner no longer produces its slot (its classes are skipped).

import { randomUUID } from 'node:crypto';
import { calendarDay, keptOn, loadAcademicCalendar } from '@busward/campus';
import {
  campusBlocks,
  itemsOn,
  type AcademicCalendar,
  type DayOverrides,
  type ScheduleItem,
} from '@busward/gtfs/day';
import { planDay, type Commute, type PlanDayInput } from '@busward/gtfs/plan';
import type { Timetable } from '@busward/gtfs/timetable';
import type { Clock } from '@busward/shared';
import type pg from 'pg';
import { inTransaction } from '../api/deps.ts';
import type { CampusStops } from './campus-stops.ts';
import type { Timetables } from './timetables.ts';

export interface PlanDeps {
  pool: pg.Pool;
  timetables: Timetables;
  /** Each building's candidate stops for the feed version in force (§4.5). */
  campusStops: CampusStops;
  clock: Clock;
  /** The day's timetable without stops LTC is skipping (served-timetable.ts); omitted: as is. */
  servedTimetable?: (tt: Timetable) => Timetable;
}

export type PlanOutcome =
  | { status: 'planned'; commutes: number; noRoute: number }
  | { status: 'nothing_to_plan' }
  | { status: 'no_static_feed' };

const REPLACEABLE = `('PLANNED', 'NO_ROUTE')`;
/** Deleted when the planner no longer produces their slot. */
const REMOVABLE = `('PLANNED', 'NO_ROUTE', 'SKIPPED')`;

interface ItemRow {
  id: string;
  building_code: string;
  weekdays: number[];
  start_secs: number;
  end_secs: number;
  first_date: string;
  last_date: string;
  interval_weeks: number;
  exdates: string[];
  kind: 'class' | 'exam' | 'custom';
}

const pd = (s: string) => Temporal.PlainDate.from(s);

/** Western's term dates (data/campus/academic-calendar.json), read once at startup. */
export const academicCalendar = loadAcademicCalendar();

function toItem(r: ItemRow): ScheduleItem {
  return {
    id: r.id,
    buildingCode: r.building_code,
    weekdays: r.weekdays,
    startSecs: r.start_secs,
    endSecs: r.end_secs,
    firstDate: pd(r.first_date),
    lastDate: pd(r.last_date),
    intervalWeeks: r.interval_weeks,
    exdates: r.exdates.map(pd),
    kind: r.kind,
  };
}

/**
 * The gtfs planner's whole-day calendar: from the earliest item start to the latest item end,
 * with no closures. Term, holiday, reading-week and exam-period rules depend on the item's kind,
 * so they are applied before this, when the items are loaded (`calendarDay`, `keptOn`).
 */
export function standInCalendar(items: readonly ScheduleItem[]): AcademicCalendar {
  if (items.length === 0) return { terms: [], closures: [] };
  let start = items[0]?.firstDate ?? pd('1970-01-01');
  let end = items[0]?.lastDate ?? start;
  for (const i of items) {
    if (Temporal.PlainDate.compare(i.firstDate, start) < 0) start = i.firstDate;
    if (Temporal.PlainDate.compare(i.lastDate, end) > 0) end = i.lastDate;
  }
  return { terms: [{ start, end }], closures: [] };
}

function leaveAtOf(c: Commute): Temporal.Instant | null {
  if (c.status !== 'PLANNED') return null;
  return c.kind === 'outbound' ? c.primary.leaveAt : (c.next[0]?.leaveAt ?? c.lastBus.leaveAt);
}

interface PlanInputs {
  settings:
    { arrive_buffer_min: number; home_gap_min: number; paused_until: string | null } | undefined;
  places: { stop_id: string; walk_minutes: number }[];
  items: ScheduleItem[];
  overrides: DayOverrides;
}

async function loadInputs(
  pool: pg.Pool,
  deviceId: string,
  date: Temporal.PlainDate,
): Promise<PlanInputs> {
  const [settings, places, items, skips] = await Promise.all([
    pool.query<{
      arrive_buffer_min: number;
      home_gap_min: number;
      paused_until: string | null;
    }>(
      `select arrive_buffer_min, home_gap_min, paused_until::text as paused_until
         from settings where device_id = $1`,
      [deviceId],
    ),
    pool.query<{ stop_id: string; walk_minutes: number }>(
      'select stop_id, walk_minutes from places where device_id = $1 order by position',
      [deviceId],
    ),
    pool.query<ItemRow>(
      `select id, building_code, weekdays, start_secs, end_secs, first_date::text as first_date,
              last_date::text as last_date, interval_weeks, exdates::text[] as exdates, kind
         from schedule_items where device_id = $1`,
      [deviceId],
    ),
    pool.query<{ item_id: string | null }>(
      'select item_id from skips where device_id = $1 and date = $2',
      [deviceId, date.toString()],
    ),
  ]);
  const s = settings.rows[0];
  return {
    settings: s,
    places: places.rows,
    // §5.2 step 1: drop what the academic calendar rules out on this date.
    items: items.rows
      .map(toItem)
      .filter((i) => keptOn(calendarDay(academicCalendar, date), i.kind)),
    overrides: {
      skips: skips.rows.map((k) => ({ date, itemId: k.item_id })),
      pausedUntil: s?.paused_until == null ? null : pd(s.paused_until),
    },
  };
}

/**
 * The device's items that happen on `date` (§5.2 step 1: calendar, skips and pause, as the
 * planner applies them), with its settings and home stops. `settings` undefined: no row.
 */
export async function itemsToday(
  pool: pg.Pool,
  deviceId: string,
  date: Temporal.PlainDate,
): Promise<Pick<PlanInputs, 'settings' | 'places' | 'items'>> {
  const { settings, places, items, overrides } = await loadInputs(pool, deviceId, date);
  return { settings, places, items: itemsOn(date, items, standInCalendar(items), overrides) };
}

/**
 * The ids of the items in the campus block that `firstItemId` starts on `date` (§5.2 step 2),
 * with the device's current schedule, settings and skips. Just that item if it no longer
 * starts a block (the schedule changed since planning).
 */
export async function blockItemIds(
  pool: pg.Pool,
  deviceId: string,
  date: Temporal.PlainDate,
  firstItemId: string,
): Promise<string[]> {
  const { settings, items, overrides } = await loadInputs(pool, deviceId, date);
  if (settings === undefined) return [firstItemId];
  const today = itemsOn(date, items, standInCalendar(items), overrides);
  const block = campusBlocks(today, settings.home_gap_min).find((b) => b.first.id === firstItemId);
  return block === undefined ? [firstItemId] : block.items.map((i) => i.id);
}

export async function planDevice(
  deps: PlanDeps,
  deviceId: string,
  date: Temporal.PlainDate,
): Promise<PlanOutcome> {
  const {
    settings: s,
    places,
    items: scheduleItems,
    overrides,
  } = await loadInputs(deps.pool, deviceId, date);
  const dateText = date.toString();

  const clear = () =>
    deps.pool.query(
      `delete from commute_plans where device_id = $1 and service_date = $2
          and state in ${REMOVABLE}`,
      [deviceId, dateText],
    );
  if (s === undefined || places.length === 0 || scheduleItems.length === 0) {
    await clear();
    return { status: 'nothing_to_plan' };
  }
  const day = await deps.timetables.forDate(date);
  if (day === null) return { status: 'no_static_feed' };

  const stopsFor = deps.campusStops.forIndex(day.timetable.index);
  const input: PlanDayInput = {
    items: scheduleItems,
    calendar: standInCalendar(scheduleItems),
    overrides,
    homes: places.map((p) => ({ stopId: p.stop_id, walkMin: p.walk_minutes })),
    campusStops: new Map(scheduleItems.map((i) => [i.buildingCode, stopsFor(i.buildingCode)])),
    buildings: new Map(
      scheduleItems.flatMap((i) => {
        const at = deps.campusStops.positionOf(i.buildingCode);
        return at === undefined ? [] : [[i.buildingCode, at] as const];
      }),
    ),
    settings: { arriveBufferMin: s.arrive_buffer_min, homeGapMin: s.home_gap_min },
  };
  const result = planDay(day.timetable, input, deps.servedTimetable?.(day.timetable));

  const now = deps.clock().toString();
  await inTransaction(deps.pool, async (client) => {
    for (const c of result.commutes) {
      const target = c.kind === 'outbound' ? c.targetAt : c.readyAt;
      await client.query(
        `insert into commute_plans (id, device_id, service_date, item_id, kind, state, target_at,
                                    leave_at, plan, feed_version_id, updated_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         on conflict (device_id, service_date, kind, item_id) do update
            set state = excluded.state, target_at = excluded.target_at,
                leave_at = excluded.leave_at, plan = excluded.plan,
                feed_version_id = excluded.feed_version_id, updated_at = excluded.updated_at
          where commute_plans.state in ${REPLACEABLE}`,
        [
          randomUUID(),
          deviceId,
          dateText,
          c.itemId,
          c.kind,
          c.status,
          target.toString(),
          leaveAtOf(c)?.toString() ?? null,
          JSON.stringify(c),
          day.version.id,
          now,
        ],
      );
    }
    // Slots that no longer exist (class deleted, moved to another day, merged into a block,
    // skipped). A slot is (kind, item); a SKIPPED row whose slot is still produced is kept.
    await client.query(
      `delete from commute_plans p where device_id = $1 and service_date = $2
          and state in ${REMOVABLE}
          and not exists (select 1 from unnest($3::text[], $4::uuid[]) as slot(kind, item_id)
                           where slot.kind = p.kind and slot.item_id = p.item_id)`,
      [
        deviceId,
        dateText,
        result.commutes.map((c) => c.kind),
        result.commutes.map((c) => c.itemId),
      ],
    );
  });

  return {
    status: 'planned',
    commutes: result.commutes.length,
    noRoute: result.commutes.filter((c) => c.status === 'NO_ROUTE').length,
  };
}
