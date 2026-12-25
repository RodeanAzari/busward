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
import { standInCalendar } from './plan-device.ts';
import { createTimetables } from './timetables.ts';

// Real LTC schedule (routes 02, 13) in force from 2026-11-29. Tuesday 2026-12-01, 07:00 Toronto.
// Expected buses, read with SQL from the raw stop_times (not from the planner):
//   route 13 from RICHQUEE (Richmond at Queens NB) to DELAHALL (Delaware Hall NB, stand-in walk 6):
//     trip 2317792 dep 08:33 (30780 s), arr 08:46 -> door 08:52
//     trip 2317793 dep 08:48 (31680 s), arr 09:01 -> door 09:07
//     trip 2317794 dep 09:03 (32580 s), arr 09:17 -> door 09:23
// A 9:30 class with a 10 min buffer needs the door by 09:20: primary 2317793 (leave 08:44 with the
// default 4 min walk), backup 2317794 (09:23, before the 9:30 start: 0 min late), safe 2317792.
const CLASS = {
  ...SAMPLE_ITEM,
  weekdays: [2],
  start_secs: 9 * 3600 + 30 * 60,
  end_secs: 10 * 3600 + 20 * 60,
  first_date: '2026-11-30',
  last_date: '2026-12-11',
};

describe.skipIf(testDatabaseUrl === undefined)('planning (Postgres)', { timeout: 60_000 }, () => {
  let pool: pg.Pool;
  const clock = testClock('2026-12-01T12:00:00Z');
  const changed: string[] = [];
  let app: FastifyInstance;
  let planner: Planner;
  let dev: TestDevice;
  const log = { info: () => undefined, error: () => undefined };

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
      log,
    );
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });
  beforeEach(async () => {
    clock.set('2026-12-01T12:00:00Z');
    changed.length = 0;
    dev = await createDevice(app);
  });

  const call = (method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, headers: dev.headers, ...(payload ? { payload } : {}) });
  const today = async () => TodayResponse.parse((await call('GET', '/v1/today')).json());
  async function setUp(item: object = CLASS): Promise<string> {
    expect(
      (await call('PUT', '/v1/places', { places: [{ stop_id: 'RICHQUEE' }] })).statusCode,
    ).toBe(200);
    const res = await call('POST', '/v1/schedule-items', item);
    expect(res.statusCode).toBe(201);
    return res.json<{ id: string }>().id;
  }

  it('plans the bus a student would take, with backup and safe, and serves it on /today', async () => {
    await setUp();
    expect(await planner.replan(dev.id)).toEqual({ status: 'planned', commutes: 2, noRoute: 0 });
    const body = await today();
    expect(body).toMatchObject({ date: '2026-12-01', times: 'scheduled', campus_data: 'stand_in' });
    const [out, back] = body.commutes;
    expect(out).toMatchObject({
      kind: 'outbound',
      state: 'PLANNED',
      target_at: '2026-12-01T14:20:00Z', // 09:20 EST
      leave_at: '2026-12-01T13:44:00Z', // 08:44 EST
    });
    expect(out?.primary?.legs).toEqual([
      {
        trip_id: '2317793',
        route_id: '13',
        service_date: '2026-12-01',
        from_stop_id: 'RICHQUEE',
        to_stop_id: 'DELAHALL',
        depart_at: '2026-12-01T13:48:00Z',
        arrive_at: '2026-12-01T14:01:00Z',
        reliability: null,
      },
    ]);
    expect(out?.primary?.door_arrival_at).toBe('2026-12-01T14:07:00Z');
    expect(out?.backup?.option.legs[0]?.trip_id).toBe('2317794');
    expect(out?.backup?.minutes_late).toBe(0);
    expect(out?.safe?.legs[0]?.trip_id).toBe('2317792');
    expect(back).toMatchObject({
      kind: 'return',
      state: 'PLANNED',
      target_at: '2026-12-01T15:20:00Z',
    });
    expect(back?.next.length).toBeGreaterThan(0);
    expect(back?.last_bus).not.toBeNull();
  });

  it('re-planning keeps the same plan ids (feedback stays attached)', async () => {
    await setUp();
    await planner.replan(dev.id);
    const first = (await today()).commutes.map((c) => c.id);
    await planner.replan(dev.id);
    expect((await today()).commutes.map((c) => c.id)).toEqual(first);
  });

  it('removes plans for a class that was deleted, and plans nothing without a schedule', async () => {
    const itemId = await setUp();
    await planner.replan(dev.id);
    expect((await call('DELETE', `/v1/schedule-items/${itemId}`)).statusCode).toBe(204);
    expect(await planner.replan(dev.id)).toEqual({ status: 'nothing_to_plan' });
    expect((await today()).commutes).toEqual([]);
  });

  it("a class moved to another weekday loses today's plans", async () => {
    const itemId = await setUp();
    await planner.replan(dev.id);
    expect((await today()).commutes).toHaveLength(2);
    const put = await call('PUT', `/v1/schedule-items/${itemId}`, { ...CLASS, weekdays: [3] });
    expect(put.statusCode).toBe(200);
    expect(await planner.replan(dev.id)).toEqual({ status: 'planned', commutes: 0, noRoute: 0 });
    expect((await today()).commutes).toEqual([]);
  });

  it("removing every home stop clears today's plans", async () => {
    await setUp();
    await planner.replan(dev.id);
    expect((await call('PUT', '/v1/places', { places: [] })).statusCode).toBe(200);
    expect(await planner.replan(dev.id)).toEqual({ status: 'nothing_to_plan' });
    expect((await today()).commutes).toEqual([]);
  });

  it('a class on another weekday gives no commute today', async () => {
    await setUp({ ...CLASS, weekdays: [3] });
    expect(await planner.replan(dev.id)).toEqual({ status: 'planned', commutes: 0, noRoute: 0 });
  });

  it('a 3:00 class is NO_ROUTE both ways, stored and shown, not dropped', async () => {
    // Door by 02:50, no earlier than 01:20 (90 min). The only bus is 2317850 (Monday service,
    // RICHQUEE 25:00:00 -> DELAHALL 25:12:00, door 01:18): too early. Riding on from DELAHALL
    // to another campus stop to land inside the window is not a real option (regression: the
    // planner once proposed 13 to DELAHALL then 02 one stop from MIDDPERT to NATSCI).
    // Home: the night ends at 04:00 and the class ends at 03:50.
    await setUp({ ...CLASS, start_secs: 3 * 3600, end_secs: 3 * 3600 + 50 * 60 });
    expect(await planner.replan(dev.id)).toEqual({ status: 'planned', commutes: 2, noRoute: 2 });
    const body = await today();
    expect(body.commutes.map((c) => [c.kind, c.state, c.leave_at, c.primary])).toEqual([
      ['outbound', 'NO_ROUTE', null, null],
      ['return', 'NO_ROUTE', null, null],
    ]);
  });

  it('does not overwrite a plan that is already being monitored', async () => {
    await setUp();
    await planner.replan(dev.id);
    await pool.query(
      "update commute_plans set state = 'MONITORING' where device_id = $1 and kind = 'outbound'",
      [dev.id],
    );
    const before = await pool.query(
      'select * from commute_plans where device_id = $1 and kind = $2',
      [dev.id, 'outbound'],
    );
    await call('PUT', '/v1/settings', {
      arrive_buffer_min: 30,
      heads_up_min: 10,
      home_gap_min: 180,
      quiet_hours: null,
      show_class_names: false,
    });
    await planner.replan(dev.id);
    const after = await pool.query(
      'select * from commute_plans where device_id = $1 and kind = $2',
      [dev.id, 'outbound'],
    );
    expect(after.rows).toEqual(before.rows);
  });

  it('a larger arrive buffer moves the primary one bus earlier', async () => {
    await setUp();
    const put = await call('PUT', '/v1/settings', {
      arrive_buffer_min: 20, // door by 09:10: 2317793 (09:07) still fits
      heads_up_min: 10,
      home_gap_min: 180,
      quiet_hours: null,
      show_class_names: false,
    });
    expect(put.statusCode).toBe(200);
    await planner.replan(dev.id);
    expect((await today()).commutes[0]?.primary?.legs[0]?.trip_id).toBe('2317793');
    await call('PUT', '/v1/settings', {
      arrive_buffer_min: 25, // door by 09:05: only 2317792 (08:52) fits
      heads_up_min: 10,
      home_gap_min: 180,
      quiet_hours: null,
      show_class_names: false,
    });
    await planner.replan(dev.id);
    expect((await today()).commutes[0]?.primary?.legs[0]?.trip_id).toBe('2317792');
  });

  it('before any loaded schedule is in force, reports no_static_feed and stores nothing', async () => {
    clock.set('2026-11-25T12:00:00Z');
    await setUp({ ...CLASS, weekdays: [3], first_date: '2026-11-23' });
    expect(await planner.replan(dev.id)).toEqual({ status: 'no_static_feed' });
    expect((await today()).commutes).toEqual([]);
  });

  it('planAll plans every device with a schedule', async () => {
    await setUp();
    const r = await planner.planAll(Temporal.PlainDate.from('2026-12-01'));
    expect(r.failed).toBe(0);
    expect((await today()).commutes).toHaveLength(2);
  });

  // Academic calendar (§5.2 step 1, Western 2026-27): Thu 2026-12-10 is the Study Day after
  // the last fall class; Tue 2026-12-15 is in the mid-year exam period.
  it('a class on a no-class day is not planned, and its plans are removed', async () => {
    clock.set('2026-12-10T12:00:00Z');
    await setUp({ ...CLASS, weekdays: [4] });
    expect(await planner.replan(dev.id)).toEqual({ status: 'nothing_to_plan' });
    expect((await today()).commutes).toEqual([]);
  });

  it('in the exam period a class is not planned but an exam is', async () => {
    clock.set('2026-12-15T12:00:00Z');
    const classId = await setUp(CLASS);
    expect(await planner.replan(dev.id)).toEqual({ status: 'nothing_to_plan' });
    const exam = { ...CLASS, kind: 'exam', first_date: '2026-12-15', last_date: '2026-12-15' };
    expect((await call('POST', '/v1/schedule-items', exam)).statusCode).toBe(201);
    expect(await planner.replan(dev.id)).toEqual({ status: 'planned', commutes: 2, noRoute: 0 });
    expect((await today()).commutes.every((c) => c.item_id !== classId)).toBe(true);
  });

  it('planAll logs once when the academic calendar does not cover the date', async () => {
    const errors: string[] = [];
    const logging = createPlanner(
      {
        pool,
        timetables: createTimetables(pool),
        campusStops: standInCampusStops(),
        clock: clock.clock,
      },
      { info: () => undefined, error: (_o, msg) => errors.push(msg) },
    );
    await setUp();
    await logging.planAll(Temporal.PlainDate.from('2026-12-01'));
    expect(errors).toEqual([]);
    await logging.planAll(Temporal.PlainDate.from('2027-09-08'));
    expect(errors).toEqual(['academic calendar does not cover this date']);
  });

  it('writes to plan inputs trigger a re-plan; reads and rejected writes do not', async () => {
    const hooked = apiApp(
      pool,
      clock.clock,
      undefined,
      () => null,
      (id) => changed.push(id),
    );
    const d = await createDevice(hooked);
    const send = (method: 'GET' | 'PUT', url: string, payload?: object) =>
      hooked.inject({ method, url, headers: d.headers, ...(payload ? { payload } : {}) });
    await send('GET', '/v1/settings');
    await send('PUT', '/v1/places', { places: [{ stop_id: 'NO_SUCH_STOP' }] }); // 400
    expect(changed).toEqual([]);
    await send('PUT', '/v1/places', { places: [{ stop_id: 'RICHQUEE' }] });
    expect(changed).toEqual([d.id]);
    await hooked.close();
  });
});

describe('standInCalendar', () => {
  it('spans the earliest first date to the latest last date, with no closures', () => {
    const d = (s: string) => Temporal.PlainDate.from(s);
    const item = (first: string, last: string) => ({
      id: 'x',
      buildingCode: 'MC',
      weekdays: [1],
      startSecs: 0,
      endSecs: 1,
      firstDate: d(first),
      lastDate: d(last),
      intervalWeeks: 1,
      exdates: [],
      kind: 'class' as const,
    });
    expect(
      standInCalendar([item('2027-01-06', '2027-04-07'), item('2026-12-01', '2027-02-01')]),
    ).toEqual({
      terms: [{ start: d('2026-12-01'), end: d('2027-04-07') }],
      closures: [],
    });
    expect(standInCalendar([])).toEqual({ terms: [], closures: [] });
  });
});
