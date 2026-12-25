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
  testClock,
  type TestDevice,
} from '../api/testing.ts';
import { createCampusStops, loadCampusSource, type CampusStopsReport } from './campus-stops.ts';
import { createPlanner } from './planner.ts';
import { createTimetables } from './timetables.ts';

// Per-building campus stops (§4.5) in the planner, on the real LTC schedule (routes 02, 13) in
// force from 2026-11-29. Tuesday 2026-12-01, home stop RICHQUEE, 9:30 class, door by 09:20.
// Read from the raw stops.txt / stop_times.txt with a separate script (not the planner):
//   Middlesex College (MC, 43.009531 -81.270281): nearest stops DELAHALL and DELAHAL2 (walk 2),
//   MIDDPERT (3), NATSCI (4), … Route 13 from RICHQUEE reaches DELAHALL:
//     2317793 dep 08:48 arr 09:01 -> door 09:03 (walk 2)
//     2317794 dep 09:03 arr 09:17 -> door 09:19 (walk 2)   <- primary (stand-in walk 6: 09:23)
//     2317795 dep 09:13 arr 09:27 -> door 09:29            <- backup, before the 9:30 start
// With the stand-in stops (DELAHALL walk 6) the primary was 2317793 (plan-device.test.ts), so
// the building's own walk is what moves the student one bus later. These walks are the
// straight-line estimates, so most tests leave out the generated walks (estimatesOnly); the
// last test uses them.
const CLASS = {
  ...SAMPLE_ITEM,
  weekdays: [2],
  start_secs: 9 * 3600 + 30 * 60,
  end_secs: 10 * 3600 + 20 * 60,
  first_date: '2026-11-30',
  last_date: '2026-12-11',
};

describe.skipIf(testDatabaseUrl === undefined)(
  'planning with building stops (Postgres)',
  { timeout: 60_000 },
  () => {
    let pool: pg.Pool;
    const clock = testClock('2026-12-01T12:00:00Z');
    let app: FastifyInstance;
    let dev: TestDevice;
    const log = { info: () => undefined, error: () => undefined };
    const reports: Parameters<CampusStopsReport>[0][] = [];

    const estimatesOnly = (report?: CampusStopsReport) =>
      createCampusStops({ ...loadCampusSource(), walks: [] }, report);
    const plannerWith = (campusStops: ReturnType<typeof createCampusStops>) =>
      createPlanner(
        { pool, timetables: createTimetables(pool), campusStops, clock: clock.clock },
        log,
      );

    beforeAll(async () => {
      pool = await freshTestPool();
      await loadFixtureFeed(pool);
      await dbArchive(pool).put(sha256(FIXTURE_ZIP), FIXTURE_ZIP, {
        fetchedAt: '2026-11-24T12:00:00Z',
        lastModified: null,
      });
      app = apiApp(pool, clock.clock);
    });
    afterAll(async () => {
      await app.close();
      await pool.end();
    });
    beforeEach(async () => {
      reports.length = 0;
      dev = await createDevice(app);
    });

    const call = (method: 'GET' | 'PUT' | 'POST', url: string, payload?: object) =>
      app.inject({ method, url, headers: dev.headers, ...(payload ? { payload } : {}) });
    const today = async () => TodayResponse.parse((await call('GET', '/v1/today')).json());
    async function setUp(buildingCode: string, homeStop = 'RICHQUEE'): Promise<void> {
      expect(
        (await call('PUT', '/v1/places', { places: [{ stop_id: homeStop }] })).statusCode,
      ).toBe(200);
      const res = await call('POST', '/v1/schedule-items', {
        ...CLASS,
        building_code: buildingCode,
      });
      expect(res.statusCode).toBe(201);
    }

    it("plans to the building's own nearest stop with its own walk", async () => {
      await setUp('MC');
      const planner = plannerWith(estimatesOnly((r) => reports.push(r)));
      expect(await planner.replan(dev.id)).toEqual({ status: 'planned', commutes: 2, noRoute: 0 });
      const [out, back] = (await today()).commutes;
      expect(out?.primary?.legs.map((l) => [l.trip_id, l.to_stop_id])).toEqual([
        ['2317794', 'DELAHALL'],
      ]);
      expect(out?.primary?.door_arrival_at).toBe('2026-12-01T14:19:00Z'); // 09:19 EST
      expect(out?.backup?.option.legs[0]?.trip_id).toBe('2317795');
      expect(out?.backup?.minutes_late).toBe(0);
      expect(out?.safe?.legs[0]?.trip_id).toBe('2317793');
      expect(back?.state).toBe('PLANNED');
      // Every building has a stop in this feed and there are no overrides: nothing to report.
      expect(reports).toEqual([
        { unmatchedOverrides: [], buildingsWithoutStops: [], staleWalks: [] },
      ]);
    });

    it('uses the generated path walk (building-stop-walks.json) over the estimate', async () => {
      // The committed file walks MC -> DELAHALL in 4 min along paths (estimate: 2). 2317794 then
      // reaches the door at 09:17 + 4 = 09:21, after the 09:20 target, so the planner takes
      // 2317793 (09:01 + 4 = 09:05) and keeps 2317794 as the backup, still before 9:30.
      await setUp('MC');
      const planner = plannerWith(createCampusStops(undefined, (r) => reports.push(r)));
      expect(await planner.replan(dev.id)).toEqual({ status: 'planned', commutes: 2, noRoute: 0 });
      const [out] = (await today()).commutes;
      expect(out?.primary?.legs.map((l) => [l.trip_id, l.to_stop_id])).toEqual([
        ['2317793', 'DELAHALL'],
      ]);
      expect(out?.primary?.door_arrival_at).toBe('2026-12-01T14:05:00Z'); // 09:05 EST
      expect(out?.backup?.option.legs[0]?.trip_id).toBe('2317794');
      expect(out?.backup?.minutes_late).toBe(0);
      // Every walk in the file still matches the buildings and this feed's stops.
      expect(reports).toEqual([
        { unmatchedOverrides: [], buildingsWithoutStops: [], staleWalks: [] },
      ]);
    });

    it('a code not in the buildings file falls back to the stand-in campus stops', async () => {
      // "NS" was the seed code; the file says NSC. Stand-in: DELAHALL walk 6, so 2317793.
      await setUp('NS');
      const planner = plannerWith(createCampusStops());
      expect(await planner.replan(dev.id)).toEqual({ status: 'planned', commutes: 2, noRoute: 0 });
      const [out] = (await today()).commutes;
      expect(out?.primary?.legs[0]?.trip_id).toBe('2317793');
      expect(out?.primary?.door_arrival_at).toBe('2026-12-01T14:07:00Z'); // 09:01 + 6
    });

    // `campus_data` decides whether the app says the stops and walks are estimates. One guessed
    // building among checked ones must still say so.
    it('/today says "verified" only while every class is in a checked building', async () => {
      const planner = plannerWith(createCampusStops());
      await setUp('MC');
      await planner.replan(dev.id);
      const checked = await today();
      expect(checked.commutes).not.toHaveLength(0);
      expect(checked.campus_data).toBe('verified');

      const second = { ...CLASS, building_code: 'NS', start_secs: 14 * 3600, end_secs: 15 * 3600 };
      expect((await call('POST', '/v1/schedule-items', second)).statusCode).toBe(201);
      await planner.replan(dev.id);
      const mixed = await today();
      expect(new Set(mixed.commutes.map((c) => c.item_id)).size).toBe(2);
      expect(mixed.campus_data).toBe('stand_in');
    });

    // §5.2 step 6, walk-instead. From the raw feed (separate script): home UNIVSUN2 (43.007963,
    // -81.265357) is 436.7 m from MC, so walk 4 + ceil(436.7 × 1.3 / 80 = 7.10) = 12 min = 720 s.
    // Route 13 trip 2317794 leaves UNIVSUN2 09:15:10, reaches DELAHALL 09:17:00, + 2 min walk:
    // leave 09:11:10, door 09:19:00, 470 s. 720 ≤ 470 + 300 (within 5 min), so "or walk: 12".
    it('suggests walking when it is within 5 min of the bus, from the building position', async () => {
      await setUp('MC', 'UNIVSUN2');
      expect(await plannerWith(estimatesOnly()).replan(dev.id)).toEqual({
        status: 'planned',
        commutes: 2,
        noRoute: 0,
      });
      const [out] = (await today()).commutes;
      expect(out?.primary?.legs.map((l) => [l.trip_id, l.to_stop_id])).toEqual([
        ['2317794', 'DELAHALL'],
      ]);
      expect(out?.primary?.door_arrival_at).toBe('2026-12-01T14:19:00Z'); // 09:19 EST
      expect(out?.walk_instead_minutes).toBe(12);
    });

    it('no walk hint when walking is far slower than the bus', async () => {
      // RICHQUEE is 3147.7 m from MC: 4 + ceil(51.15) = 56 min against a 16 min bus trip.
      await setUp('MC');
      await plannerWith(estimatesOnly()).replan(dev.id);
      const [out] = (await today()).commutes;
      expect(out?.primary?.legs[0]?.trip_id).toBe('2317794');
      expect(out?.walk_instead_minutes).toBeNull();
    });

    it('no walk hint for a code not in the buildings file (no position to walk to)', async () => {
      await setUp('NS', 'UNIVSUN2');
      await plannerWith(createCampusStops()).replan(dev.id);
      const [out] = (await today()).commutes;
      expect(out?.primary).not.toBeNull();
      expect(out?.walk_instead_minutes).toBeNull();
    });

    it('a building with no usable stop is NO_ROUTE both ways, and is reported', async () => {
      // Overrides take MC's whole list away (as a founder could, stop by stop).
      const source = loadCampusSource();
      const day = await createTimetables(pool).forDate(Temporal.PlainDate.from('2026-12-01'));
      if (day === null) throw new Error('fixture feed not in force');
      const mc = createCampusStops(source).forIndex(day.timetable.index)('MC');
      expect(mc.length).toBeGreaterThan(0);
      const emptied = createCampusStops(
        {
          ...source,
          overrides: mc.map((s) => ({ buildingCode: 'MC', stopId: s.stopId, walkMinutes: null })),
        },
        (r) => reports.push(r),
      );
      await setUp('MC');
      expect(await plannerWith(emptied).replan(dev.id)).toEqual({
        status: 'planned',
        commutes: 2,
        noRoute: 2,
      });
      expect((await today()).commutes.map((c) => [c.kind, c.state])).toEqual([
        ['outbound', 'NO_ROUTE'],
        ['return', 'NO_ROUTE'],
      ]);
      expect(reports).toEqual([
        { unmatchedOverrides: [], buildingsWithoutStops: ['MC'], staleWalks: [] },
      ]);
    });
  },
);
