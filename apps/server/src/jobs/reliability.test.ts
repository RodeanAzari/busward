// The rule the founder approved (DECISIONS 2026-12-24 "Reliability figures"): weekdays only, by
// route, direction, stop and hour, from at least 20 trips on at least 10 days, over 5 min late.
// Trips are real ones from the 2026-11-24 fixture; the observations are made up around them.
// That feed removes the weekday service on 2026-12-25, 12-31 and 2027-01-01.

import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadFixtureFeed } from '../api/testing.ts';
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import { rebuildReliability, rebuildReliabilityIfEmpty } from './reliability.ts';

const clockAt = (iso: string) => () => Temporal.Instant.from(iso);
/** Wednesday 2026-12-23, 04:30 in Toronto. */
const NIGHT = clockAt('2026-12-23T09:30:00Z');
/** Ten weekdays before it. */
const DAYS = [
  ...['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'],
  ...['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'],
];
const H8 = 8 * 3600;

describe.skipIf(testDatabaseUrl === undefined)(
  'reliability job (Postgres)',
  { timeout: 60_000 },
  () => {
    let pool: pg.Pool;
    let version: number;
    /** Route 02 trips in each direction. */
    let out: string[];
    let back: string[];

    beforeAll(async () => {
      pool = await freshTestPool();
      await loadFixtureFeed(pool);
      version = (await pool.query<{ id: number }>('select id from feed_versions')).rows[0]?.id ?? 0;
      const trips = async (direction: number) =>
        (
          await pool.query<{ trip_id: string }>(
            `select trip_id from trips where route_id = '02' and direction_id = $1
              order by trip_id limit 5`,
            [direction],
          )
        ).rows.map((r) => r.trip_id);
      out = await trips(0);
      back = await trips(1);
    });
    afterAll(() => pool.end());
    beforeEach(async () => {
      await pool.query('delete from rt_observations');
      await pool.query('delete from stop_reliability');
    });

    interface Seen {
      delay: number | null;
      trip?: string | undefined;
      stop?: string;
      secs?: number;
      canceled?: boolean;
      version?: number | null;
    }
    let sequence = 0;
    async function see(date: string, o: Seen) {
      await pool.query(
        `insert into rt_observations (service_date, trip_id, stop_sequence, route_id, stop_id,
           scheduled_departure_secs, delay_secs, was_canceled, was_skipped, feed_version_id)
         values ($1, $2, $3, '02', $4, $5, $6, $7, false, $8)`,
        [
          date,
          o.trip ?? out[0],
          sequence++,
          o.stop ?? 'WESTSAR2',
          o.secs ?? H8,
          o.delay,
          o.canceled ?? false,
          o.version === undefined ? version : o.version,
        ],
      );
    }
    /** One bus per delay, spread over `days` in turn. */
    async function seeAll(delays: readonly number[], o: Omit<Seen, 'delay'> = {}, days = DAYS) {
      for (const [i, delay] of delays.entries()) {
        await see(days[i % days.length] ?? '', { ...o, delay });
      }
    }
    const times = (n: number, delay: number) => Array.from({ length: n }, () => delay);

    const rows = async () =>
      (
        await pool.query<{
          direction_id: number;
          stop_id: string;
          hour: number;
          late_share: number;
          weekdays: number;
          p80_late_secs: number;
        }>('select * from stop_reliability order by stop_id, direction_id, hour')
      ).rows;

    it('late is over 5 minutes, not 5 minutes exactly; shares lean to the overall share', async () => {
      await seeAll([...times(15, 300), ...times(5, 301)], { stop: 'A' });
      await seeAll(times(20, 600), { stop: 'B' });
      expect(await rebuildReliability(pool, NIGHT)).toBe(2);
      const [a, b] = await rows();
      // Overall 25 of 40 = 0.625, counted as 10 more trips in each group.
      expect(a?.late_share).toBeCloseTo((5 + 6.25) / 30, 10);
      expect(b?.late_share).toBeCloseTo((20 + 6.25) / 30, 10);
      expect(a?.weekdays).toBe(10);
    });

    it('needs 20 trips and 10 weekdays', async () => {
      await seeAll(times(20, 0), { stop: 'ENOUGH' });
      await seeAll(times(19, 0), { stop: 'FEWTRIPS' });
      await seeAll(times(40, 0), { stop: 'FEWDAYS' }, DAYS.slice(0, 9));
      await rebuildReliability(pool, NIGHT);
      expect((await rows()).map((r) => r.stop_id)).toEqual(['ENOUGH']);
    });

    it('keeps directions and hours apart, and hours after midnight at 24 and up', async () => {
      await seeAll(times(20, 0), { secs: H8 + 3599 });
      await seeAll(times(20, 0), { secs: H8 + 3600 });
      await seeAll(times(20, 0), { secs: 24 * 3600 + 60 });
      await seeAll(times(20, 900), { trip: back[0] });
      await rebuildReliability(pool, NIGHT);
      expect((await rows()).map((r) => [r.direction_id, r.hour])).toEqual([
        [0, 8],
        [0, 9],
        [0, 24],
        [1, 8],
      ]);
    });

    it('puts different trips in the same hour in one group', async () => {
      for (const trip of out.slice(0, 2)) await seeAll(times(10, 0), { trip });
      expect(await rebuildReliability(pool, NIGHT)).toBe(1);
    });

    it('leaves out weekends, holidays, today, days over 42 back and buses with no lateness', async () => {
      const newYear = clockAt('2027-01-05T09:30:00Z'); // window 2026-11-24 to 2027-01-04
      await seeAll(times(20, 0));
      // Each of these is late; any one counted would show in the figures.
      const late = { delay: 3600 };
      await see('2026-12-05', late); // Saturday
      await see('2026-12-06', late); // Sunday
      await see('2026-12-25', late); // Friday, service removed
      await see('2027-01-01', late); // Friday, service removed
      await see('2027-01-05', late); // today
      await see('2026-11-23', late); // Monday, 43 days back
      await see('2026-12-14', { ...late, version: null }); // direction unknown
      await see('2026-12-15', { delay: null, canceled: true });
      await rebuildReliability(pool, newYear);
      expect(await rows()).toEqual([expect.objectContaining({ late_share: 0, weekdays: 10 })]);
    });

    it('counts the first and last day of the window', async () => {
      const newYear = clockAt('2027-01-05T09:30:00Z');
      await seeAll(times(20, 0));
      await see('2026-11-24', { delay: 0 }); // 42 days back
      await see('2027-01-04', { delay: 0 }); // yesterday
      await rebuildReliability(pool, newYear);
      expect((await rows())[0]?.weekdays).toBe(12);
    });

    it('p80_late_secs is reached by at least a fifth of trips, exactly a fifth included', async () => {
      await seeAll([...times(16, 60), ...times(4, 900)], { stop: 'FIFTH' });
      await seeAll([...times(17, 60), ...times(3, 900)], { stop: 'LESS' });
      await rebuildReliability(pool, NIGHT);
      expect((await rows()).map((r) => [r.stop_id, r.p80_late_secs])).toEqual([
        ['FIFTH', 900],
        ['LESS', 60],
      ]);
    });

    it('replaces the old figures, and at startup counts only when there are none', async () => {
      await seeAll(times(20, 0), { stop: 'OLD' });
      expect(await rebuildReliabilityIfEmpty(pool, NIGHT)).toBe(1);
      await pool.query('delete from rt_observations');
      await seeAll(times(20, 0), { stop: 'NEW' });
      expect(await rebuildReliabilityIfEmpty(pool, NIGHT)).toBeNull();
      expect((await rows()).map((r) => r.stop_id)).toEqual(['OLD']);
      await rebuildReliability(pool, NIGHT);
      expect((await rows()).map((r) => r.stop_id)).toEqual(['NEW']);
    });

    it('with no observations leaves no figures', async () => {
      expect(await rebuildReliability(pool, NIGHT)).toBe(0);
    });
  },
);
