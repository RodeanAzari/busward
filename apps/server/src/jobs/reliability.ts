// Reliability figures (P2-1; DECISIONS 2026-12-24): how often buses run over 5 minutes late, by
// route, direction, stop and hour, counted every night from the feed logger's observations.
// Counted once a night, not per request: a full count took 8-21 s in production.

import type pg from 'pg';
import { transitDate, type Clock } from '@busward/shared';
import { inTransaction } from '../api/deps.ts';

export const RELIABILITY = {
  /** Past days counted, up to yesterday. */
  windowDays: 42,
  lateOverSecs: 300,
  minTrips: 20,
  minWeekdays: 10,
  /** Smoothing: each group counts as this many extra trips at the overall share. */
  typicalTrips: 10,
} as const;

/** The pool's 5 s limit is for requests; this count reads millions of rows. */
const REBUILD_TIMEOUT_MS = 5 * 60_000;

/**
 * SQL: whether `date` (a date) is a day the figures describe, under static version `version`:
 * a weekday on which LTC removes no service. Used both to count and to show, so a holiday bus
 * is neither counted nor given a weekday's figure.
 */
export const ordinaryWeekday = (date: string, version: string) =>
  `(extract(isodow from ${date}) < 6 and not exists (
      select 1 from calendar_dates cd
       where cd.feed_version_id = ${version} and cd.date = ${date} and cd.exception_type = 2))`;

/**
 * Recount `stop_reliability` from the window's observations, in one transaction, so readers see
 * the old figures or the new ones. Cancelled and skipped stops have no lateness and are not
 * counted. Returns how many groups had enough trips to keep.
 */
export async function rebuildReliability(pool: pg.Pool, clock: Clock): Promise<number> {
  const today = transitDate(clock());
  return inTransaction(pool, async (client) => {
    await client.query(`set local statement_timeout = ${String(REBUILD_TIMEOUT_MS)}`);
    await client.query('delete from stop_reliability');
    // A variable, because pg's types leave out the per-query `query_timeout` it supports.
    const count: pg.QueryConfig & { query_timeout: number } = {
      // Days are counted as bits of a bigint: count(distinct service_date) would sort every row
      // again, slow with production's 4 MB work_mem.
      text: `
        with groups as materialized (
          select t.route_id, t.direction_id, o.stop_id, o.scheduled_departure_secs / 3600 as hour,
                 count(*) as trips,
                 count(*) filter (where o.delay_secs > $3) as late,
                 bit_count(bit_or(1::bigint << (o.service_date - $1::date))::bit(64)) as weekdays,
                 percentile_disc(0.2) within group (order by o.delay_secs desc) as p80
            from rt_observations o
            join trips t on t.feed_version_id = o.feed_version_id and t.trip_id = o.trip_id
           where o.service_date >= $1::date and o.service_date < $2::date
             and o.delay_secs is not null and t.direction_id is not null
             and ${ordinaryWeekday('o.service_date', 'o.feed_version_id')}
           group by 1, 2, 3, 4
        ), overall as (
          select sum(late)::float8 / sum(trips)::float8 as share from groups
        )
        insert into stop_reliability
               (route_id, direction_id, stop_id, hour, late_share, weekdays, p80_late_secs)
        select route_id, direction_id, stop_id, hour,
               (late + $4::float8 * share) / (trips + $4::float8), weekdays, p80
          from groups, overall
         where trips >= $5 and weekdays >= $6`,
      values: [
        today.subtract({ days: RELIABILITY.windowDays }).toString(),
        today.toString(),
        RELIABILITY.lateOverSecs,
        RELIABILITY.typicalTrips,
        RELIABILITY.minTrips,
        RELIABILITY.minWeekdays,
      ],
      query_timeout: REBUILD_TIMEOUT_MS,
    };
    return (await client.query(count)).rowCount ?? 0;
  });
}

/** At startup: count now if there are no figures yet (first deploy), else wait for the night. */
export async function rebuildReliabilityIfEmpty(
  pool: pg.Pool,
  clock: Clock,
): Promise<number | null> {
  const res = await pool.query('select 1 from stop_reliability limit 1');
  return res.rows.length > 0 ? null : rebuildReliability(pool, clock);
}
