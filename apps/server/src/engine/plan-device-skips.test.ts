// Skips and re-planning (CLAUDE.md §2.4 item 8, §5.2 step 1): a skipped commute stays skipped
// or is removed, never planned again, and undoing a skip brings the commute back.

import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadStandInStops } from '@bustle/campus/stand-in';
import { SkipPlanResponse, TodayResponse } from '@bustle/shared';
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import { sha256 } from '../feeds/capture.ts';
import { dbArchive } from '../feeds/static-refresh.ts';
import {
  apiApp,
  createDevice,
  FIXTURE_ZIP,
  loadFixtureFeed,
  SAMPLE_ITEM,
  testClock,
  type TestDevice,
} from '../api/testing.ts';
import { createPlanner, type Planner } from './planner.ts';
import { createTimetables } from './timetables.ts';

// Tuesday 2026-12-01, 07:00 Toronto, real LTC schedule from RICHQUEE (see plan-device.test.ts).
const CLASS = {
  ...SAMPLE_ITEM,
  weekdays: [2],
  first_date: '2026-11-30',
  last_date: '2026-12-11',
};
// 9:30–10:20 and 11:00–11:50: a 40-minute gap, so one campus block (home gap 180 min).
const LATER = { ...CLASS, label: 'CS 2211', start_secs: 11 * 3600, end_secs: 11 * 3600 + 50 * 60 };

describe.skipIf(testDatabaseUrl === undefined)(
  'skips and planning (Postgres)',
  { timeout: 60_000 },
  () => {
    let pool: pg.Pool;
    const clock = testClock('2026-12-01T12:00:00Z');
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
          campusStops: loadStandInStops(),
          clock: clock.clock,
        },
        { info: () => undefined, error: () => undefined },
      );
    });
    afterAll(async () => {
      await app.close();
      await pool.end();
    });
    beforeEach(async () => {
      clock.set('2026-12-01T12:00:00Z');
      dev = await createDevice(app);
      expect(
        (await call('PUT', '/v1/places', { places: [{ stop_id: 'RICHQUEE' }] })).statusCode,
      ).toBe(200);
    });

    function call(method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, payload?: object) {
      return app.inject({ method, url, headers: dev.headers, ...(payload ? { payload } : {}) });
    }
    const commutes = async () =>
      TodayResponse.parse((await call('GET', '/v1/today')).json()).commutes.map((c) => ({
        id: c.id,
        kind: c.kind,
        item: c.item_id,
        state: c.state,
      }));
    async function addItem(item: object): Promise<string> {
      const res = await call('POST', '/v1/schedule-items', item);
      expect(res.statusCode).toBe(201);
      return res.json<{ id: string }>().id;
    }
    async function skipPlan(id: string) {
      const res = await call('POST', `/v1/plans/${id}/skip`);
      expect(res.statusCode).toBe(200);
      return SkipPlanResponse.parse(res.json());
    }
    const planned = { status: 'planned', commutes: 2, noRoute: 0 };

    it('skipping the outbound skips every class in the block, so nothing is planned again', async () => {
      const first = await addItem(CLASS);
      const second = await addItem(LATER);
      expect(await planner.replan(dev.id)).toEqual(planned);
      const [out, back] = await commutes();
      expect(out).toMatchObject({ kind: 'outbound', item: first });
      expect(back).toMatchObject({ kind: 'return', item: second });

      const res = await skipPlan(out?.id ?? '');
      expect(res.skips.map((s) => s.item_id).sort()).toEqual([first, second].sort());
      // Before the re-plan, both are SKIPPED, so the monitor stops at once.
      expect((await commutes()).map((c) => c.state)).toEqual(['SKIPPED', 'SKIPPED']);
      expect(await planner.replan(dev.id)).toEqual({ status: 'planned', commutes: 0, noRoute: 0 });
      expect(await commutes()).toEqual([]);
      expect(await planner.replan(dev.id)).toEqual({ status: 'planned', commutes: 0, noRoute: 0 });
      expect(await commutes()).toEqual([]);
    });

    it('skipping the return keeps the outbound and the return stays SKIPPED through re-plans', async () => {
      await addItem(CLASS);
      await planner.replan(dev.id);
      const [out, back] = await commutes();
      expect((await skipPlan(back?.id ?? '')).skips).toEqual([]);
      await call('PUT', '/v1/settings', {
        arrive_buffer_min: 20,
        heads_up_min: 10,
        home_gap_min: 180,
        quiet_hours: null,
        show_class_names: false,
      });
      expect(await planner.replan(dev.id)).toEqual(planned);
      expect(await commutes()).toEqual([
        { id: out?.id, kind: 'outbound', item: out?.item, state: 'PLANNED' },
        { id: back?.id, kind: 'return', item: back?.item, state: 'SKIPPED' },
      ]);
    });

    it('a whole-day skip gives no commutes, and undoing it brings them back', async () => {
      await addItem(CLASS);
      await planner.replan(dev.id);
      expect(await commutes()).toHaveLength(2);
      expect((await call('POST', '/v1/skips', { date: '2026-12-01' })).statusCode).toBe(201);
      expect(await planner.replan(dev.id)).toEqual({ status: 'planned', commutes: 0, noRoute: 0 });
      expect(await commutes()).toEqual([]);
      expect((await call('DELETE', '/v1/skips', { date: '2026-12-01' })).statusCode).toBe(204);
      expect(await planner.replan(dev.id)).toEqual(planned);
      expect((await commutes()).map((c) => c.state)).toEqual(['PLANNED', 'PLANNED']);
    });

    it('undo restores a commute even if the re-plan after the skip has not run yet', async () => {
      await addItem(CLASS);
      await planner.replan(dev.id);
      const [out] = await commutes();
      const { skips } = await skipPlan(out?.id ?? '');
      expect(skips).toHaveLength(1);
      expect((await call('DELETE', '/v1/skips', skips[0])).statusCode).toBe(204);
      expect(await planner.replan(dev.id)).toEqual(planned);
      expect((await commutes()).map((c) => [c.kind, c.state])).toEqual([
        ['outbound', 'PLANNED'],
        ['return', 'PLANNED'],
      ]);
    });

    it('skipping the first class while its commute is monitored stops it and plans the next class', async () => {
      const first = await addItem(CLASS);
      const second = await addItem(LATER);
      await planner.replan(dev.id);
      await pool.query(
        "update commute_plans set state = 'MONITORING' where device_id = $1 and kind = 'outbound'",
        [dev.id],
      );
      const res = await call('POST', '/v1/skips', { date: '2026-12-01', item_id: first });
      expect(res.statusCode).toBe(201);
      expect((await commutes())[0]).toMatchObject({ item: first, state: 'SKIPPED' });
      await planner.replan(dev.id);
      expect((await commutes()).map((c) => [c.kind, c.item, c.state])).toEqual([
        ['outbound', second, 'PLANNED'],
        ['return', second, 'PLANNED'],
      ]);
    });

    it("a skip on another date leaves today's commutes alone", async () => {
      const first = await addItem(CLASS);
      await planner.replan(dev.id);
      await call('POST', '/v1/skips', { date: '2026-12-08', item_id: first });
      await call('POST', '/v1/skips', { date: '2026-12-02' });
      expect(await planner.replan(dev.id)).toEqual(planned);
      expect((await commutes()).map((c) => c.state)).toEqual(['PLANNED', 'PLANNED']);
      // And the skipped date itself is empty when it comes.
      clock.set('2026-12-08T12:00:00Z');
      expect(await planner.replan(dev.id)).toEqual({ status: 'planned', commutes: 0, noRoute: 0 });
    });
  },
);
