// Past lateness on /v1/departures and /v1/today (DECISIONS 2026-12-24 "Reliability figures").
// Real LTC trips (fixture ltc/2026-11-24), the commute of today.test.ts: Tuesday 2026-12-01, home
// RICHQUEE, class 9:30 (14:30Z), planned bus route 13 trip 2317793 (direction 1) at 8:48. The
// figures themselves are made up; how they are counted is tested in jobs/reliability.test.ts.

import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DeparturesResponse, TodayResponse } from '@busward/shared';
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import { createPlanner } from '../engine/planner.ts';
import { createTimetables } from '../engine/timetables.ts';
import { sha256 } from '../feeds/capture.ts';
import { dbArchive } from '../feeds/static-refresh.ts';
import { silent } from '../notify/testing.ts';
import { addReliability, type CommuteSource } from './reliability.ts';
import {
  apiApp,
  createDevice,
  FIXTURE_ZIP,
  loadFixtureFeed,
  SAMPLE_ITEM,
  standInCampusStops,
  testClock,
  type TestDevice,
} from './testing.ts';

const HOME = 'RICHQUEE';
const TUESDAY = '2026-12-01T13:30:00Z'; // 8:30 in Toronto

describe.skipIf(testDatabaseUrl === undefined)(
  'reliability in API answers (Postgres)',
  { timeout: 60_000 },
  () => {
    let pool: pg.Pool;
    let app: FastifyInstance;
    let dev: TestDevice;
    let version: number;
    const clock = testClock(TUESDAY);
    const log = { error: () => undefined };

    beforeAll(async () => {
      pool = await freshTestPool();
      await loadFixtureFeed(pool);
      version = (await pool.query<{ id: number }>('select id from feed_versions')).rows[0]?.id ?? 0;
      await dbArchive(pool).put(sha256(FIXTURE_ZIP), FIXTURE_ZIP, {
        fetchedAt: '2026-11-24T12:00:00Z',
        lastModified: null,
      });
      app = apiApp(pool, clock.clock);
      dev = await createDevice(app);
      const send = async (method: 'PUT' | 'POST', url: string, payload: object) => {
        const res = await app.inject({ method, url, headers: dev.headers, payload });
        expect(res.statusCode).toBeLessThan(300);
      };
      await send('PUT', '/v1/places', { places: [{ stop_id: HOME }] });
      await send('POST', '/v1/schedule-items', {
        ...SAMPLE_ITEM,
        weekdays: [2],
        first_date: '2026-11-30',
        last_date: '2026-12-11',
      });
      clock.set('2026-12-01T12:00:00Z');
      await createPlanner(
        {
          pool,
          timetables: createTimetables(pool),
          campusStops: standInCampusStops(),
          clock: clock.clock,
        },
        silent,
      ).replan(dev.id);
    });
    afterAll(async () => {
      await app.close();
      await pool.end();
    });
    beforeEach(async () => {
      clock.set(TUESDAY);
      await pool.query('delete from stop_reliability');
    });

    const figure = (stop: string, hour: number, over: { dir?: number; p80?: number } = {}) =>
      pool.query(
        `insert into stop_reliability (route_id, direction_id, stop_id, hour, late_share,
           weekdays, p80_late_secs) values ('13', $1, $2, $3, 0.2, 14, $4)`,
        [over.dir ?? 1, stop, hour, over.p80 ?? 0],
      );
    const SHOWN = { late_share: 0.2, weekdays: 14 };

    async function departures() {
      const res = await app.inject({ url: `/v1/departures?stop_id=${HOME}`, headers: dev.headers });
      expect(res.statusCode).toBe(200);
      return DeparturesResponse.parse(res.json()).departures;
    }
    async function outbound() {
      const res = await app.inject({ url: '/v1/today', headers: dev.headers });
      expect(res.statusCode).toBe(200);
      const c = TodayResponse.parse(res.json()).commutes.find((x) => x.kind === 'outbound');
      if (c?.primary == null || c.safe === null) throw new Error('no commute with a safe option');
      return { ...c, primary: c.primary, safe: c.safe };
    }

    describe('GET /v1/departures', () => {
      it('gives each bus the figure for its own hour, and null where there is none', async () => {
        await figure(HOME, 8);
        const list = await departures();
        const hour = (d: { scheduled_at: string }) =>
          Temporal.Instant.from(d.scheduled_at).toZonedDateTimeISO('America/Toronto').hour;
        const at8 = list.filter((d) => d.route_id === '13' && hour(d) === 8);
        const later = list.filter((d) => hour(d) > 8);
        expect(at8.length).toBeGreaterThan(0);
        expect(later.length).toBeGreaterThan(0);
        for (const d of at8) expect(d.reliability).toEqual(SHOWN);
        for (const d of later) expect(d.reliability).toBeNull();
      });

      it('does not use the figure for the other direction or another stop', async () => {
        await figure(HOME, 8, { dir: 0 });
        await figure('WESTSAR2', 8);
        for (const d of await departures()) expect(d.reliability).toBeNull();
      });

      it('shows none on a Saturday or on a holiday weekday', async () => {
        for (const h of [8, 9, 10, 11, 12]) await figure(HOME, h);
        for (const day of ['2026-12-05', '2026-12-25']) {
          clock.set(`${day}T15:00:00Z`); // 10:00
          const list = await departures();
          expect(list.length, day).toBeGreaterThan(0);
          for (const d of list) expect(d.reliability, day).toBeNull();
        }
        clock.set('2026-12-24T15:00:00Z'); // an ordinary Thursday
        expect((await departures())[0]?.reliability).toEqual(SHOWN);
      });

      it('still gives the times when the lookup fails', async () => {
        await pool.query('alter table stop_reliability rename to gone');
        try {
          const list = await departures();
          expect(list.length).toBeGreaterThan(0);
          for (const d of list) expect(d.reliability).toBeNull();
        } finally {
          await pool.query('alter table gone rename to stop_reliability');
        }
      });
    });

    describe('GET /v1/today', () => {
      it('gives the planned bus its figure at the boarding stop', async () => {
        await figure(HOME, 8);
        const c = await outbound();
        expect(c.primary.legs[0]).toMatchObject({ trip_id: '2317793', reliability: SHOWN });
        expect(c.backup?.option.legs[0]).toMatchObject({ trip_id: '2317794', reliability: null });
        expect(c).not.toHaveProperty('often_late'); // nothing known at the campus stop
      });

      it('often_late only when a fifth of buses would miss the start of class', async () => {
        const { primary } = await outbound();
        const last = primary.legs.at(-1);
        if (last === undefined) throw new Error('no leg');
        const arrive = Temporal.Instant.from(last.arrive_at).toZonedDateTimeISO('America/Toronto');
        const slack = Temporal.Instant.from('2026-12-01T14:30:00Z')
          .since(Temporal.Instant.from(primary.door_arrival_at))
          .total('seconds');
        expect(slack).toBeGreaterThan(0);
        await figure(last.to_stop_id, arrive.hour, { p80: slack });
        expect((await outbound()).often_late).toBe(false); // there exactly at the start
        await pool.query('update stop_reliability set p80_late_secs = $1', [slack + 1]);
        expect((await outbound()).often_late).toBe(true);
      });
    });

    describe('often_late', () => {
      /** The planned commute above, with a figure that makes its bus often late. */
      async function source() {
        const commute = await outbound();
        const last = commute.primary.legs.at(-1);
        if (last === undefined) throw new Error('no leg');
        for (const h of [8, 9]) await figure(last.to_stop_id, h, { p80: 7200 });
        return { commute, feedVersionId: version, classStartSecs: SAMPLE_ITEM.start_secs };
      }
      const judge = async (s: CommuteSource) => {
        await addReliability(pool, '2026-12-01', [s], log);
        return s.commute.often_late;
      };
      const watching = (option: NonNullable<CommuteSource['commute']['primary']>) => ({
        phase: 'MONITORING' as const,
        told: null,
        primary: option,
        backup: null,
        forecast: {
          as_of: TUESDAY,
          realtime_as_of: null,
          primary: {
            trip_id: option.legs[0]?.trip_id ?? '',
            departs_at: TUESDAY,
            leave_at: TUESDAY,
            door_arrival_at: TUESDAY,
            problem: null,
            time_source: 'scheduled' as const,
            scheduled_reason: 'feed_unavailable' as const,
          },
          backup: null,
        },
      });

      it('is judged while the monitor watches the planned bus', async () => {
        const s = await source();
        const { primary } = s.commute;
        expect(await judge({ ...s, commute: { ...s.commute, monitor: watching(primary) } })).toBe(
          true,
        );
      });

      it('is left out once the monitor moved the student to another bus', async () => {
        const s = await source();
        const { backup } = s.commute;
        if (backup === null) throw new Error('no backup');
        const commute = { ...s.commute, monitor: watching(backup.option) };
        expect(await judge({ ...s, commute })).toBeUndefined();
      });

      it('is left out without an earlier bus to offer, and for trips home', async () => {
        const s = await source();
        expect(await judge({ ...s, commute: { ...s.commute, safe: null } })).toBeUndefined();
        expect(await judge({ ...s, commute: { ...s.commute, kind: 'return' } })).toBeUndefined();
      });
    });
  },
);
