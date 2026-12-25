// Planning around stops LTC is skipping (CLAUDE.md §5.2 step 4), through the planner and Postgres.
// Real feeds on the schedule in force: 14:00 on Wednesday 2026-12-02, when every route 13 bus
// skipped WELLWAT1, and Monday evening 2026-11-30, when every route 02 bus skipped DUNDWEL2 (Q34).
// The 03:32 capture (ltc/2026-12-23-night) is a day without classes, so the planner plans nothing
// on it; planning on it is tested in gtfs/skipped-stops.test.ts.
// Expected buses are from the raw stop_times rows quoted below.

import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { decodeTripUpdates, type TripUpdatesFeed } from '@busward/gtfs/rt';
import { parseStaticZip } from '@busward/gtfs/static';
import { indexFeed, timetableOn } from '@busward/gtfs/timetable';
import { TodayResponse } from '@busward/shared';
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
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import { sha256 } from '../feeds/capture.ts';
import { initialPollerState, isStale } from '../feeds/poller.ts';
import { dbArchive } from '../feeds/static-refresh.ts';
import { silent } from '../notify/testing.ts';
import { createPlanner, type Planner } from './planner.ts';
import { createServedTimetable } from './served-timetable.ts';
import { createTimetables } from './timetables.ts';

const feed = (path: string) =>
  decodeTripUpdates(
    new Uint8Array(
      readFileSync(
        new URL(`../../../../data/fixtures/ltc/${path}/tripUpdates.pb`, import.meta.url),
      ),
    ),
  );
const WEDNESDAY = feed('2026-12-02-early/rt/2026-12-02T19-00-02Z');
const MONDAY = feed('2026-11-30/rt/2026-11-30T23-47-38Z');

// 17:50 less the 10 min buffer: at the building by 17:40, from DELAHALL (walk 6). Route 13:
//   2317827  WELLWIL1 16:55:56, WELLWAT1 16:57:32 → DELAHALL 17:29  door 17:35  ← latest by 17:40
//   2317828  WELLWIL1 17:08:46, WELLWAT1 17:10:28 → DELAHALL 17:42  (too late)
const LAB = {
  ...SAMPLE_ITEM,
  weekdays: [3],
  start_secs: 17 * 3600 + 50 * 60,
  end_secs: 19 * 3600,
  first_date: '2026-12-02',
  last_date: '2026-12-02',
};

describe.skipIf(testDatabaseUrl === undefined)(
  'planning around skipped stops (Postgres)',
  { timeout: 60_000 },
  () => {
    let pool: pg.Pool;
    const clock = testClock();
    // As in main.ts: the poller's latest feed, used only while it is fresh.
    const tripUpdates = initialPollerState<TripUpdatesFeed>();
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
          servedTimetable: createServedTimetable(() =>
            isStale(tripUpdates, clock.clock) ? null : tripUpdates.latest,
          ),
        },
        silent,
      );
    });
    afterAll(async () => {
      await app.close();
      await pool.end();
    });
    beforeEach(async () => {
      clock.set('2026-12-02T19:00:30Z'); // 28 s after the feed's header
      tripUpdates.latest = WEDNESDAY;
      dev = await createDevice(app);
    });

    async function setUp(item: object, homes: Record<string, number>) {
      const send = (method: 'PUT' | 'POST', url: string, payload: object) =>
        app.inject({ method, url, headers: dev.headers, payload });
      const places = Object.entries(homes).map(([stop_id, walk_minutes]) => ({
        stop_id,
        walk_minutes,
      }));
      expect((await send('PUT', '/v1/places', { places })).statusCode).toBe(200);
      expect((await send('POST', '/v1/schedule-items', item)).statusCode).toBe(201);
    }
    async function outbound() {
      const res = await app.inject({ method: 'GET', url: '/v1/today', headers: dev.headers });
      const c = TodayResponse.parse(res.json()).commutes.find((x) => x.kind === 'outbound');
      const leg = c?.primary?.legs[0];
      return { state: c?.state, trip: leg?.trip_id, from: leg?.from_stop_id };
    }
    const planned = (from: string) => ({ state: 'PLANNED', trip: '2317827', from });

    it('planning everyone boards at the home stop the bus will serve', async () => {
      await setUp(LAB, { WELLWAT1: 2, WELLWIL1: 5 });
      await planner.planAll(Temporal.PlainDate.from('2026-12-02'));
      expect(await outbound()).toEqual(planned('WELLWIL1'));
    });

    it.each([
      ['no feed has been received', null, '2026-12-02T19:00:30Z'],
      ['the feed is stale (over 120 s)', WEDNESDAY, '2026-12-02T19:02:03Z'],
    ])('plans on the timetable alone when %s', async (_, latest, now) => {
      tripUpdates.latest = latest;
      clock.set(now);
      await setUp(LAB, { WELLWAT1: 2, WELLWIL1: 5 });
      await planner.replan(dev.id);
      expect(await outbound()).toEqual(planned('WELLWAT1'));
    });

    it('keeps a monitored plan when the only home stop is skipped, never NO_ROUTE', async () => {
      await setUp(LAB, { WELLWAT1: 2 });
      expect(await planner.replan(dev.id)).toMatchObject({ status: 'planned' });
      expect(await outbound()).toEqual(planned('WELLWAT1'));
    });

    it('re-planning follows the feed when the stop is served again', async () => {
      await setUp(LAB, { WELLWAT1: 2, WELLWIL1: 5 });
      await planner.replan(dev.id);
      expect(await outbound()).toEqual(planned('WELLWIL1'));
      tripUpdates.latest = { ...WEDNESDAY, trips: [] };
      await planner.replan(dev.id);
      expect(await outbound()).toEqual(planned('WELLWAT1'));
    });

    it('Q34: a change on Monday evening avoids DUNDWEL2, skipped by every route 02 bus', async () => {
      // Class 21:00, door by 20:50. Route 02 → NATSCI: 2314228 DUNDWAT2 20:16:06, DUNDWEL2
      // 20:17 → 20:37; the next, 2314264, arrives 20:49, door too late (stand-in walk > 1 min).
      clock.set('2026-11-30T23:47:40Z');
      tripUpdates.latest = MONDAY;
      const late = {
        ...LAB,
        weekdays: [1],
        start_secs: 21 * 3600,
        end_secs: 22 * 3600,
        first_date: '2026-11-30',
        last_date: '2026-11-30',
      };
      await setUp(late, { DUNDWEL2: 1, DUNDWAT2: 4 });
      await planner.replan(dev.id);
      expect(await outbound()).toEqual({ state: 'PLANNED', trip: '2314228', from: 'DUNDWAT2' });
      tripUpdates.latest = null;
      await planner.replan(dev.id);
      expect(await outbound()).toEqual({ state: 'PLANNED', trip: '2314228', from: 'DUNDWEL2' });
    });
  },
);

describe('createServedTimetable', { timeout: 60_000 }, () => {
  it('builds once per feed, and again for a new feed or another timetable', () => {
    const index = indexFeed(parseStaticZip(FIXTURE_ZIP));
    const wed = timetableOn(index, Temporal.PlainDate.from('2026-12-02'));
    const mon = timetableOn(index, Temporal.PlainDate.from('2026-11-30'));
    let latest: TripUpdatesFeed | null = WEDNESDAY;
    const served = createServedTimetable(() => latest);
    const first = served(wed);
    expect(first).not.toBe(wed);
    expect(served(wed)).toBe(first);
    expect(served(mon)).toBe(mon); // Wednesday's skips do not touch Monday
    latest = { ...WEDNESDAY };
    expect(served(wed)).not.toBe(first);
    latest = null;
    expect(served(wed)).toBe(wed);
  });
});
