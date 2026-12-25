// Holidays (CLAUDE.md §5.2 step 1, Phase 1 checklist item 9: no alerts on holidays or outside
// term), through the server's planner with the real LTC schedule and Western's calendar file.
// LTC's own holiday service is tested in the pure planner (packages/gtfs plan.test.ts, Christmas
// Day on service 6); here the point is that the server never plans a class on a statutory
// holiday, even on a day LTC runs buses, and plans it again on the next class day.

import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TodayResponse } from '@busward/shared';
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import { sha256 } from '../feeds/capture.ts';
import { dbArchive } from '../feeds/static-refresh.ts';
import {
  apiApp,
  createDevice,
  FIXTURE_ZIP,
  loadFixtureFeed,
  SAMPLE_ITEM,
  standInCampusStops,
  testClock,
  type TestDevice,
} from '../api/testing.ts';
import { createPlanner, type Planner } from './planner.ts';
import { createTimetables } from './timetables.ts';

// A Friday 9:30 class from RICHQUEE (route 13), all year. The feed (routes 02, 13) is in force
// 2026-11-29 to 2027-02-06. Its calendar_dates.txt, read from the raw file:
//   6,20261225,1 / 2,20261225,2     Christmas Day: holiday service 6 instead of weekday 2
//   30,20270101,1 / 2,20270101,2    New Year's Day: service 30 instead of 2
// Route 13 runs on both (trips.txt: 64 trips on service 6, 68 on service 30), so buses exist.
// data/campus/academic-calendar.json: fall classes end 2026-12-09, winter classes start
// 2027-01-04; Good Friday 2027-03-26 is a no-class day inside the winter term.
// On an ordinary Friday the class takes trip 2317793 (service 2), as on the Tuesday in
// plan-device.test.ts: RICHQUEE 08:48 → DELAHALL 09:01, door 09:07.
const FRIDAYS = {
  ...SAMPLE_ITEM,
  weekdays: [5],
  first_date: '2026-11-30',
  last_date: '2027-04-09',
};

describe.skipIf(testDatabaseUrl === undefined)(
  'holidays and planning (Postgres)',
  { timeout: 60_000 },
  () => {
    let pool: pg.Pool;
    const clock = testClock('2026-12-04T12:00:00Z');
    let app: FastifyInstance;
    let planner: Planner;
    let dev: TestDevice;

    beforeAll(async () => {
      pool = await freshTestPool();
      await loadFixtureFeed(pool);
      await dbArchive(pool).put(sha256(FIXTURE_ZIP), FIXTURE_ZIP, {
        fetchedAt: '2026-11-24T12:00:00Z',
        lastModified: null,
      });
      app = apiApp(pool, clock.clock);
      planner = createPlanner(
        {
          pool,
          timetables: createTimetables(pool),
          campusStops: standInCampusStops(),
          clock: clock.clock,
        },
        { info: () => undefined, error: () => undefined },
      );
      dev = await createDevice(app);
      expect(
        (await call('PUT', '/v1/places', { places: [{ stop_id: 'RICHQUEE' }] })).statusCode,
      ).toBe(200);
      expect((await call('POST', '/v1/schedule-items', FRIDAYS)).statusCode).toBe(201);
    });
    afterAll(async () => {
      await app.close();
      await pool.end();
    });
    beforeEach(() => {
      clock.set('2026-12-04T12:00:00Z');
    });

    function call(method: 'GET' | 'PUT' | 'POST', url: string, payload?: object) {
      return app.inject({ method, url, headers: dev.headers, ...(payload ? { payload } : {}) });
    }
    /** Plan the Friday `date` at 07:00 Toronto (EST) and read it back from /today. */
    async function planFriday(date: string) {
      clock.set(`${date}T12:00:00Z`);
      const outcome = await planner.replan(dev.id);
      const body = TodayResponse.parse((await call('GET', '/v1/today')).json());
      expect(body.date).toBe(date);
      const out = body.commutes.find((c) => c.kind === 'outbound');
      return { outcome, commutes: body.commutes, trip: out?.primary?.legs[0]?.trip_id };
    }

    it('an ordinary Friday in term is planned on weekday service', async () => {
      const r = await planFriday('2026-12-04');
      expect(r.outcome).toEqual({ status: 'planned', commutes: 2, noRoute: 0 });
      expect(r.trip).toBe('2317793');
    });

    it('Christmas Day: LTC runs holiday service, but no commute is planned (between terms)', async () => {
      const r = await planFriday('2026-12-25');
      expect(r.outcome).toEqual({ status: 'nothing_to_plan' });
      expect(r.commutes).toEqual([]);
    });

    it("New Year's Day: nothing planned either", async () => {
      const r = await planFriday('2027-01-01');
      expect(r.outcome).toEqual({ status: 'nothing_to_plan' });
      expect(r.commutes).toEqual([]);
    });

    it('the first Friday of the winter term is planned again on weekday service', async () => {
      const r = await planFriday('2027-01-08');
      expect(r.outcome).toEqual({ status: 'planned', commutes: 2, noRoute: 0 });
      expect(r.trip).toBe('2317793');
    });

    it('Good Friday, a statutory holiday inside the term: ruled out before any schedule is needed', async () => {
      // 2027-03-26 is after the loaded feed ends (2027-02-06). Were the holiday ignored, the
      // planner would get as far as the feed and report no_static_feed instead.
      const r = await planFriday('2027-03-26');
      expect(r.outcome).toEqual({ status: 'nothing_to_plan' });
      expect(r.commutes).toEqual([]);
    });
  },
);
