// POST /v1/plans/:id/position and the monitor re-planning from it (founder decision
// 2026-12-07; first slice of Ride mode, CLAUDE.md §2.4, §9, §10.5).
//
// Real LTC route 13 (fixture ltc/2026-11-24), Tuesday 2026-12-01, as monitor-loop.test.ts:
// home RICHQUEE (set walk 4), class 9:30 (EST = UTC−5).
//   primary 2317793 dep 13:48Z; plan leave_at (dep − walk) 13:44Z → trip window from 13:24Z.
//     With the set walk: heads-up 13:33, leave now 13:43 (leave_at 13:48 − 4 − 1).
//   backup  2317794 dep 14:03Z.
// 1 km from the stop the §4.5 walk is 1000 × 1.3 ÷ 80 = 16.25 → 17 min, so leave_at becomes
// 13:48 − 17 − 1 = 13:30 (and 13:45 for the backup).

import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NO_LIVE } from '@busward/gtfs/live';
import { ErrorResponse, TodayResponse } from '@busward/shared';
import { buildApp } from '../app.ts';
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import { createMonitor, type Monitor } from '../engine/monitor-loop.ts';
import { createPlanner, type Planner } from '../engine/planner.ts';
import { createTimetables } from '../engine/timetables.ts';
import { sha256 } from '../feeds/capture.ts';
import { dbArchive } from '../feeds/static-refresh.ts';
import { loggerOptions } from '../log.ts';
import { createNotifier } from '../notify/notifier.ts';
import { fakePush, silent } from '../notify/testing.ts';
import {
  createDevice,
  FIXTURE_ZIP,
  loadFixtureFeed,
  SAMPLE_ITEM,
  standInCampusStops,
  testClock,
  type TestDevice,
} from './testing.ts';

const CLASS = {
  ...SAMPLE_ITEM,
  weekdays: [2],
  start_secs: 9 * 3600 + 30 * 60,
  end_secs: 10 * 3600 + 20 * 60,
  first_date: '2026-11-30',
  last_date: '2026-12-11',
};
const DAY = '2026-12-01';
const METRES_PER_DEG = (6_371_008.8 * Math.PI) / 180;

function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, done) {
      lines.push(chunk.toString());
      done();
    },
  });
  return { stream, text: () => lines.join('') };
}

describe.skipIf(testDatabaseUrl === undefined)(
  'trip positions (Postgres)',
  { timeout: 120_000 },
  () => {
    let pool: pg.Pool;
    const clock = testClock(`${DAY}T12:00:00Z`);
    let app: FastifyInstance;
    let planner: Planner;
    let push: ReturnType<typeof fakePush>;
    let monitor: Monitor;
    let dev: TestDevice;
    let planId: string;
    let returnId: string;
    let stop: { lat: number; lon: number };
    // Everything the API and the monitor log, at debug level, for the whole suite.
    const logs = capture();
    const logger = pino(loggerOptions('debug'), logs.stream);

    beforeAll(async () => {
      pool = await freshTestPool();
      await loadFixtureFeed(pool);
      await dbArchive(pool).put(sha256(FIXTURE_ZIP), FIXTURE_ZIP, {
        fetchedAt: '2026-11-24T12:00:00Z',
        lastModified: null,
      });
      const timetables = createTimetables(pool);
      planner = createPlanner(
        { pool, timetables, campusStops: standInCampusStops(), clock: clock.clock },
        silent,
      );
      app = buildApp({
        pool,
        clock: clock.clock,
        timetables,
        currentAlerts: () => null,
        currentTripUpdates: () => null,
        currentVehiclePositions: () => null,
        checkDatabase: () => Promise.resolve(true),
        staticFeedVersion: () => Promise.resolve(null),
        realtimeFeedAgeSeconds: () => null,
        feedHealth: () => Promise.reject(new Error('feed health is not used here')),
        monitor: { missed: (d, p) => monitor.missed(d, p) },
        logger: { ...loggerOptions('debug'), stream: logs.stream },
      });
      const s = await pool.query<{ lat: number; lon: number }>(
        `select lat, lon from stops where stop_id = 'RICHQUEE' limit 1`,
      );
      if (s.rows[0] === undefined) throw new Error('RICHQUEE missing from the fixture');
      stop = s.rows[0];
    });
    afterAll(async () => {
      await app.close();
      await pool.end();
    });

    beforeEach(async () => {
      clock.set(`${DAY}T12:00:00Z`);
      push = fakePush();
      monitor = createMonitor({
        pool,
        timetables: createTimetables(pool),
        campusStops: standInCampusStops(),
        notifier: createNotifier({ pool, push: push.client, clock: clock.clock, log: silent }),
        clock: clock.clock,
        live: () => NO_LIVE,
        log: logger.child({ worker: 'monitor' }),
      });
      dev = await createDevice(app);
      await call('PUT', '/v1/places', { places: [{ stop_id: 'RICHQUEE' }] });
      await call('PUT', '/v1/devices/me/push-token', {
        push_token: `ExponentPushToken[${dev.id}]`,
        platform: 'ios',
      });
      await call('POST', '/v1/schedule-items', CLASS);
      await planner.replan(dev.id);
      const commutes = (await today()).commutes;
      planId = commutes.find((c) => c.kind === 'outbound')?.id ?? '';
      returnId = commutes.find((c) => c.kind === 'return')?.id ?? '';
      expect(planId).not.toBe('');
      expect(returnId).not.toBe('');
    });

    const call = (method: 'GET' | 'PUT' | 'POST', url: string, payload?: object, who = dev) =>
      app.inject({ method, url, headers: who.headers, ...(payload ? { payload } : {}) });
    const today = async () => TodayResponse.parse((await call('GET', '/v1/today')).json());
    const outbound = async () => (await today()).commutes.find((c) => c.id === planId);
    const at = (hms: string) => Temporal.Instant.from(`${DAY}T${hms}Z`);

    /** A point `m` metres due north of the home stop, with digits easy to search logs for. */
    const north = (m: number) => ({ lat: stop.lat + m / METRES_PER_DEG, lon: stop.lon });
    const body = (m: number, recordedAt = clock.clock(), accuracy = 9.5) => ({
      ...north(m),
      accuracy_m: accuracy,
      recorded_at: recordedAt.toString(),
    });
    const send = (payload: object, id = planId, who = dev) =>
      call('POST', `/v1/plans/${id}/position`, payload, who);
    const stored = async (id = planId) =>
      (
        await pool.query<{ lat: number; recorded_at: Date }>(
          'select lat, recorded_at from trip_positions where plan_id = $1',
          [id],
        )
      ).rows;
    const errorCode = (res: { json: () => unknown }) => ErrorResponse.parse(res.json()).error.code;

    /** Tick every 30 s; before each tick, the phone sends `metres(t)` if not null. */
    async function ticks(
      from: string,
      to: string,
      metres: (t: string) => number | null = () => null,
    ) {
      const pushed: string[] = [];
      for (let t = at(from); Temporal.Instant.compare(t, at(to)) <= 0; t = t.add({ seconds: 30 })) {
        clock.set(t.toString());
        const hms = t.toString().slice(11, 19);
        const m = metres(hms);
        if (m !== null) expect((await send(body(m))).statusCode).toBe(204);
        const before = push.sent.length;
        await monitor.tick();
        for (const msg of push.sent.slice(before)) {
          const data = msg.data as { plan_id?: string } | undefined;
          if (data?.plan_id === planId) pushed.push(`${hms} ${msg.title}`);
        }
      }
      return pushed;
    }

    describe('the trip window (glossary: 20 min before the leave time until arrival)', () => {
      it('opens 20 min before the plan leave_at (13:24Z), inclusive', async () => {
        expect((await outbound())?.leave_at).toBe(`${DAY}T13:44:00Z`);
        clock.set(`${DAY}T13:23:59Z`); // 20:01 before
        const early = await send(body(100));
        expect(early.statusCode).toBe(409);
        expect(errorCode(early)).toBe('outside_trip_window');
        expect(await stored()).toEqual([]);
        clock.set(`${DAY}T13:24:00Z`);
        expect((await send(body(100))).statusCode).toBe(204);
        clock.set(`${DAY}T13:24:01Z`); // 19:59 before
        expect((await send(body(200))).statusCode).toBe(204);
        expect(await stored()).toHaveLength(1); // one row per plan, replaced
        expect((await stored())[0]?.lat).toBeCloseTo(north(200).lat, 9);
      });

      it('closes at the planned arrival', async () => {
        const arrival = Temporal.Instant.from((await outbound())?.primary?.door_arrival_at ?? '');
        clock.set(arrival.toString());
        expect((await send(body(0))).statusCode).toBe(204);
        clock.set(arrival.add({ seconds: 1 }).toString());
        const late = await send(body(0));
        expect(late.statusCode).toBe(409);
        expect(errorCode(late)).toBe('outside_trip_window');
      });

      it('refuses a return trip, and a commute that is over or skipped', async () => {
        clock.set(`${DAY}T13:30:00Z`);
        expect((await send(body(0), returnId)).statusCode).toBe(409);
        for (const state of ['DONE', 'EXPIRED', 'SKIPPED', 'NO_ROUTE']) {
          await pool.query('update commute_plans set state = $2 where id = $1', [planId, state]);
          const res = await send(body(0));
          expect(res.statusCode, state).toBe(409);
        }
        expect(await stored()).toEqual([]);
      });

      it("treats another device's plan exactly like a missing one", async () => {
        clock.set(`${DAY}T13:30:00Z`);
        const other = await createDevice(app);
        const theirs = await send(body(0), planId, other);
        const missing = await send(body(0), crypto.randomUUID(), other);
        expect([theirs.statusCode, missing.statusCode]).toEqual([404, 404]);
        expect(theirs.body).toBe(missing.body);
        expect(await stored()).toEqual([]);
      });
    });

    describe('validation', () => {
      it.each([
        ['latitude above 90', { lat: 90.0001 }],
        ['longitude below -180', { lon: -180.5 }],
        ['negative accuracy', { accuracy_m: -1 }],
        ['accuracy above 5 km', { accuracy_m: 5000.5 }],
        ['a string latitude', { lat: '43' }],
        ['an unknown field', { speed: 1.2 }],
        ['a date without time', { recorded_at: DAY }],
        ['a time without an offset', { recorded_at: `${DAY}T13:30:00` }],
        ['recorded more than 2 min ago', { recorded_at: `${DAY}T13:27:59Z` }],
        ['recorded more than 30 s ahead', { recorded_at: `${DAY}T13:30:31Z` }],
      ])('refuses %s with 400 and stores nothing', async (_, over) => {
        clock.set(`${DAY}T13:30:00Z`);
        const res = await send({ ...body(0), ...over });
        expect(res.statusCode).toBe(400);
        expect(errorCode(res)).toBe('invalid_request');
        expect(await stored()).toEqual([]);
      });

      it('accepts the limits: 2 min old, 30 s ahead, accuracy 0 and 5000, the poles', async () => {
        const cases = (now: Temporal.Instant) => [
          { recorded_at: now.subtract({ seconds: 120 }).toString() },
          { recorded_at: now.add({ seconds: 30 }).toString() },
          { accuracy_m: 0 },
          { accuracy_m: 5000 },
          { lat: 90, lon: 180 },
          { lat: -90, lon: -180 },
          // Any offset, not only Z.
          {
            recorded_at: now
              .toZonedDateTimeISO('America/Toronto')
              .toString({ timeZoneName: 'never' }),
          },
        ];
        for (let i = 0; i < 7; i++) {
          // 11 s apart, under the rate limit.
          clock.set(
            at('13:30:00')
              .add({ seconds: 11 * i })
              .toString(),
          );
          const over = cases(clock.clock())[i] ?? {};
          const res = await send({ ...body(0), ...over });
          expect(res.statusCode, JSON.stringify(over)).toBe(204);
          await pool.query('delete from trip_positions where plan_id = $1', [planId]);
        }
      });

      it('keeps the newest fix when an older one arrives late', async () => {
        clock.set(`${DAY}T13:30:00Z`);
        expect((await send(body(300, at('13:29:50')))).statusCode).toBe(204);
        expect((await send(body(100, at('13:29:40')))).statusCode).toBe(204);
        const [row] = await stored();
        expect(row?.lat).toBeCloseTo(north(300).lat, 9);
      });

      it('limits each device to 6 a minute (one every 10 s on average)', async () => {
        clock.set(`${DAY}T13:30:00Z`);
        const codes: number[] = [];
        for (let i = 0; i < 7; i++) codes.push((await send(body(0))).statusCode);
        expect(codes).toEqual([204, 204, 204, 204, 204, 204, 429]);
        // Another device is not held back.
        const other = await createDevice(app);
        expect((await send(body(0), crypto.randomUUID(), other)).statusCode).toBe(404);
      });
    });

    describe('the monitor re-plans from the position', () => {
      /** The walk from the phone kept with the alert, wherever the stored state has it (F10). */
      const keptWalk = async () => {
        const res = await pool.query<{ monitor: unknown }>(
          'select monitor from commute_plans where id = $1',
          [planId],
        );
        return /"positionWalkMin":\d+/.exec(JSON.stringify(res.rows[0]?.monitor))?.[0] ?? null;
      };

      it('forgets the walk from the phone when the trip ends, and not before (F10)', async () => {
        await ticks('13:00:00', '13:47:30', (t) =>
          t >= '13:24:00' && t <= '13:29:00' ? 1000 : null,
        );
        // The bus leaves at 13:48; until then the walk still decides the leave time (position.ts).
        expect(await keptWalk()).toBe('"positionWalkMin":17');
        await ticks('13:48:00', '14:00:00');
        const c = await outbound();
        expect(c?.state).toBe('DONE');
        expect(await keptWalk()).toBeNull();
        // What the student was told stays: "Was this alert right?" asks about it.
        expect(c?.monitor?.told?.leave_at).toBe(`${DAY}T13:30:00Z`);
      });

      it('forgets it for a skipped trip too (F10)', async () => {
        await ticks('13:00:00', '13:25:00', (t) => (t >= '13:24:00' ? 1000 : null));
        expect(await keptWalk()).toBe('"positionWalkMin":17');
        expect((await call('POST', `/v1/plans/${planId}/skip`)).statusCode).toBe(200);
        await monitor.tick();
        expect(await keptWalk()).toBeNull();
      });

      it('1 km away: alerts 13:24 and 13:30 instead of 13:33 and 13:43; GET /v1/today says 17 min', async () => {
        // The phone sends from 13:24; the student sets off at 13:30 and walks at the §4.5
        // pace (80 ÷ 1.3 m of straight line a minute) with the app open until 13:40.
        const pace = 80 / 1.3;
        const sent = await ticks('13:00:00', '14:00:00', (t) => {
          if (t < '13:24:00' || t > '13:40:00') return null;
          const walked = Math.max(0, at(t).since(at('13:30:00')).total('minutes')) * pace;
          return 1000 - walked;
        });
        expect(sent).toEqual(['13:24:00 Leave in 6 min', '13:30:00 Leave now']);
        expect((await outbound())?.state).toBe('DONE');
        // The plan keeps the set walk: its stored leave time is unchanged.
        expect((await outbound())?.leave_at).toBe(`${DAY}T13:44:00Z`);
      });

      it('GET /v1/today reports the walk and the leave time the monitor uses', async () => {
        await ticks('13:00:00', '13:23:30');
        clock.set(`${DAY}T13:25:00Z`);
        expect((await send(body(1000))).statusCode).toBe(204);
        const c = await outbound();
        expect(c?.position_walk_min).toBe(17);
        expect(c?.monitor?.forecast.primary.leave_at).toBe(`${DAY}T13:30:00Z`);
        // Stale after 2 min: back to null and the set walk (nothing was told yet).
        clock.set(`${DAY}T13:27:01Z`);
        const later = await outbound();
        expect(later?.position_walk_min).toBeNull();
        expect(later?.monitor?.forecast.primary.leave_at).toBe(`${DAY}T13:43:00Z`);
        // Inaccurate fixes are not used either.
        expect((await send(body(1000, clock.clock(), 101))).statusCode).toBe(204);
        expect((await outbound())?.position_walk_min).toBeNull();
      });

      it('cannot make the bus from here: one switch to the backup, said once', async () => {
        // Leave now at 13:43 with the set walk. At 13:44 the phone is 1 km away: by that walk
        // leave_at was 13:30. Confirmed at 13:44:30: the 9:03 backup, leave_at 13:45.
        const sent = await ticks('13:00:00', '14:10:00', (t) =>
          t === '13:44:00' || t === '13:44:30' ? 1000 : null,
        );
        expect(sent).toEqual([
          '13:33:00 Leave in 10 min',
          '13:43:00 Leave now',
          '13:44:30 Too late for Route 13 at 8:48 · Leave at 8:45',
          '13:45:00 Leave now',
        ]);
        const out = await outbound();
        expect(out?.primary?.legs[0]?.trip_id).toBe('2317794');
        expect(out?.state).toBe('DONE');
        // The switch is stored with the set walk (leave_at = 9:03 − 4).
        expect(out?.leave_at).toBe(`${DAY}T13:59:00Z`);
      });

      it('deletes the position when the trip ends, and pushes and logs never hold it', async () => {
        await ticks('13:00:00', '13:44:00', (t) =>
          t >= '13:24:00' && t <= '13:29:00' ? 1000 : null,
        );
        // Sent while the trip is on (at the stop): stored.
        clock.set(`${DAY}T13:44:00Z`);
        expect((await send(body(0))).statusCode).toBe(204);
        // Kept while the trip is on (the bus leaves at 13:48).
        await ticks('13:44:30', '13:47:30');
        expect(await stored()).toHaveLength(1);
        await ticks('13:48:00', '14:00:00');
        expect((await outbound())?.state).toBe('DONE');
        expect(await stored()).toEqual([]);

        const pushes = JSON.stringify(push.sent);
        const logged = logs.text();
        expect(logged).toContain(planId); // the logs did see this commute's requests
        for (const m of [0, 100, 200, 300, 1000]) {
          const { lat, lon } = north(m);
          for (const v of [lat, lon]) {
            const digits = v.toFixed(4);
            expect(pushes).not.toContain(digits);
            expect(logged).not.toContain(digits);
          }
        }
      });

      it('deletes the position of a skipped commute and of one past its arrival', async () => {
        clock.set(`${DAY}T13:30:00Z`);
        expect((await send(body(0))).statusCode).toBe(204);
        expect((await call('POST', `/v1/plans/${planId}/skip`)).statusCode).toBe(200);
        await monitor.tick();
        expect(await stored()).toEqual([]);

        // Still MONITORING (say the monitor was down) but past the planned arrival.
        await pool.query(`update commute_plans set state = 'MONITORING' where id = $1`, [planId]);
        expect((await send(body(0))).statusCode).toBe(204);
        const arrival = Temporal.Instant.from((await outbound())?.primary?.door_arrival_at ?? '');
        clock.set(arrival.add({ seconds: 1 }).toString());
        await monitor.tick();
        expect(await stored()).toEqual([]);
      });
    });
  },
);
