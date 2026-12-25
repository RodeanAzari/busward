import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NO_LIVE, type LiveIndex } from '@busward/gtfs/live';
import { MAX_PER_DAY } from '@busward/gtfs/monitor';
import { TodayResponse } from '@busward/shared';
import { buildApp } from '../app.ts';
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import { sha256 } from '../feeds/capture.ts';
import { dbArchive } from '../feeds/static-refresh.ts';
import { createNotifier, type Notifier } from '../notify/notifier.ts';
import { fakePush, silent } from '../notify/testing.ts';
import {
  createDevice,
  FIXTURE_ZIP,
  loadFixtureFeed,
  SAMPLE_ITEM,
  standInCampusStops,
  testClock,
  type TestDevice,
} from '../api/testing.ts';
import { createMonitor, type Monitor } from './monitor-loop.ts';
import { createPlanner, type Planner } from './planner.ts';
import { createTimetables } from './timetables.ts';

// The last-bus warning end to end (DECISIONS 2026-12-08), on real LTC route 13 (fixture
// ltc/2026-11-24, schedule from 2026-11-29), Tuesday 2026-12-01, home RICHQUEE (walk 4), a class
// in MC (stand-in campus stops) 22:00–23:00 EST (03:00–04:00Z on 2026-12-02).
// Tonight's last bus home, from the planner on the fixture: trip 2317777 from DELAHAL2 (walk 6,
// stop_sequence 10) at 0:46:33 (05:46:33Z; LTC's interpolated time), to RICHQUE2.
//   leave-by (§5.3) = 0:46:33 − 6 − 1 = 0:39:33 (05:39:33Z): 99.5 min after the class: late.
//   warning due 15 min before = 05:24:33Z → first 30 s tick 05:25:00Z.
//   trip-home digest 10 min before the class ends = 03:50:00Z.
const LATE_CLASS = {
  ...SAMPLE_ITEM,
  weekdays: [2],
  start_secs: 22 * 3600,
  end_secs: 23 * 3600,
  first_date: '2026-11-30',
  last_date: '2026-12-11',
};
const TOKEN = 'ExponentPushToken[last-bus-test]';
const DATE = '2026-12-01';
const DIGEST = 'Buses home after class';
const WARNING = 'Last bus home';

describe.skipIf(testDatabaseUrl === undefined)(
  'last-bus warning (Postgres)',
  { timeout: 120_000 },
  () => {
    let pool: pg.Pool;
    const clock = testClock('2026-12-01T12:00:00Z');
    let app: FastifyInstance;
    let planner: Planner;
    let push: ReturnType<typeof fakePush>;
    let live: LiveIndex = NO_LIVE;
    let monitor: Monitor;
    let dev: TestDevice;

    const newNotifier = () =>
      createNotifier({ pool, push: push.client, clock: clock.clock, log: silent });
    const newMonitor = (notifier: Pick<Notifier, 'send' | 'pushesSentToday'> = newNotifier()) =>
      createMonitor({
        pool,
        timetables: createTimetables(pool),
        campusStops: standInCampusStops(),
        notifier,
        clock: clock.clock,
        live: () => live,
        log: silent,
      });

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
      });
    });
    afterAll(async () => {
      await app.close();
      await pool.end();
    });

    const call = (method: 'GET' | 'PUT' | 'POST', url: string, payload?: object) =>
      app.inject({ method, url, headers: dev.headers, ...(payload ? { payload } : {}) });
    const today = async () => TodayResponse.parse((await call('GET', '/v1/today')).json());
    const returns = async () => (await today()).commutes.filter((c) => c.kind === 'return');
    const settings = async (over: object) => {
      const current = (await call('GET', '/v1/settings')).json<Record<string, unknown>>();
      const update = Object.fromEntries(
        Object.entries(current).filter(([k]) => k !== 'paused_until'),
      );
      const res = await call('PUT', '/v1/settings', { ...update, ...over });
      expect(res.statusCode).toBe(200);
    };
    const addClass = async (item: object) => {
      const res = await call('POST', '/v1/schedule-items', item);
      expect(res.statusCode).toBe(201);
      return res.json<{ id: string }>().id;
    };
    /** The outbound alerts are not under test here: mark them done so they stay quiet. */
    const outboundDone = () =>
      pool.query(
        `update commute_plans set state = 'DONE' where device_id = $1 and kind = 'outbound'`,
        [dev.id],
      );

    beforeEach(async () => {
      clock.set('2026-12-01T12:00:00Z');
      live = NO_LIVE;
      push = fakePush();
      monitor = newMonitor();
      dev = await createDevice(app);
      expect(
        (await call('PUT', '/v1/places', { places: [{ stop_id: 'RICHQUEE' }] })).statusCode,
      ).toBe(200);
      expect(
        (await call('PUT', '/v1/devices/me/push-token', { push_token: TOKEN, platform: 'android' }))
          .statusCode,
      ).toBe(204);
    });

    /** Tick every 30 s from `from` to `to` (UTC on 2026-12-02), returning "HH:MM:SS title". */
    async function ticks(from: string, to: string, m: Monitor = monitor) {
      const pushed: string[] = [];
      for (
        let t = Temporal.Instant.from(`2026-12-02T${from}Z`);
        Temporal.Instant.compare(t, Temporal.Instant.from(`2026-12-02T${to}Z`)) <= 0;
        t = t.add({ seconds: 30 })
      ) {
        clock.set(t.toString());
        const before = push.sent.length;
        await m.tick();
        for (const msg of push.sent.slice(before)) {
          pushed.push(`${t.toString().slice(11, 19)} ${msg.title}`);
        }
      }
      return pushed;
    }
    const logRows = async () =>
      (
        await pool.query<{ kind: string; sequence: number; status: string; error: string | null }>(
          `select kind, sequence, status, error from notification_log where device_id = $1
            order by kind, sequence`,
          [dev.id],
        )
      ).rows;
    /** A late evening planned: class 22:00–23:00, outbound quiet. */
    async function lateEvening() {
      const id = await addClass(LATE_CLASS);
      await planner.replan(dev.id);
      await outboundDone();
      return id;
    }

    it('a late evening: the digest at 22:50, then one warning at 0:25, never repeated', async () => {
      await lateEvening();
      expect(await ticks('03:45:00', '03:55:00')).toEqual([`03:50:00 ${DIGEST}`]);
      expect(await ticks('05:20:00', '05:50:00')).toEqual([`05:25:00 ${WARNING}`]);
      const warning = push.sent.at(-1);
      expect(warning).toMatchObject({
        to: TOKEN,
        title: WARNING,
        body: 'Still on campus? Route 13 at 12:46 from Delaware Hall SB (scheduled) — leave by 12:39',
        // A leave alert, but not "leave now": high-importance Android channel, not time-sensitive.
        channelId: 'leave-alerts',
        interruptionLevel: 'active',
        // Undeliverable after the leave-by time (05:39:33Z, 14 min 33 s away).
        ttl: 873,
      });
      // Replaces the digest in the commute's one notification slot (§5.4).
      expect(warning?.collapseId).toBe(push.sent[0]?.collapseId);
      expect(warning).not.toHaveProperty('categoryId');
      expect(await logRows()).toEqual([
        { kind: 'return', sequence: 0, status: 'sent', error: null },
        { kind: 'return', sequence: 1, status: 'sent', error: null },
      ]);
      // A restarted process does not send it again.
      expect(await ticks('05:25:30', '06:30:00', newMonitor())).toEqual([]);
    });

    it('a restart before the warning is due: it still goes out, once', async () => {
      await lateEvening();
      await ticks('03:45:00', '03:55:00');
      expect(await ticks('05:24:30', '05:24:30')).toEqual([]);
      monitor = newMonitor();
      expect(await ticks('05:25:00', '05:30:00')).toEqual([`05:25:00 ${WARNING}`]);
    });

    it('a send that fails (Expo unreachable) is not retried: the log key is taken', async () => {
      await lateEvening();
      await ticks('03:45:00', '03:55:00');
      push.ticket(() => ({ status: 'error', error: 'http_500' }));
      expect(await ticks('05:25:00', '05:25:00')).toEqual([`05:25:00 ${WARNING}`]);
      push.ticket((m) => ({ status: 'ok', id: `t-${String(push.sent.indexOf(m))}` }));
      expect(await ticks('05:25:30', '05:40:00')).toEqual([]);
    });

    it('a server down until after leave-by: no late warning', async () => {
      await lateEvening();
      await ticks('03:45:00', '03:55:00');
      expect(await ticks('05:40:00', '06:00:00')).toEqual([]);
      expect((await logRows()).filter((r) => r.sequence === 1)).toEqual([]);
    });

    it('"skip today" after the digest: no warning', async () => {
      await lateEvening();
      await ticks('03:45:00', '03:55:00');
      expect((await call('POST', '/v1/skips', { date: DATE })).statusCode).toBe(201);
      expect(await ticks('05:20:00', '05:45:00')).toEqual([]);
    });

    it('the block skipped before the evening: no digest, no warning', async () => {
      await lateEvening();
      const out = (await today()).commutes.find((c) => c.kind === 'outbound');
      // The outbound is DONE in these tests; skip it the way the app does, before it starts.
      await pool.query(`update commute_plans set state = 'PLANNED' where id = $1`, [out?.id]);
      expect((await call('POST', `/v1/plans/${out?.id ?? ''}/skip`)).statusCode).toBe(200);
      await planner.replan(dev.id);
      await outboundDone();
      expect(await ticks('03:45:00', '03:55:00')).toEqual([]);
      expect(await ticks('05:20:00', '05:45:00')).toEqual([]);
    });

    it('"not taking the bus home" (return skipped): no digest, no warning', async () => {
      await lateEvening();
      const [back] = await returns();
      expect((await call('POST', `/v1/plans/${back?.id ?? ''}/skip`)).statusCode).toBe(200);
      expect(await ticks('03:45:00', '03:55:00')).toEqual([]);
      expect(await ticks('05:20:00', '05:45:00')).toEqual([]);
    });

    it('paused after the digest: no warning', async () => {
      await lateEvening();
      await ticks('03:45:00', '03:55:00');
      expect((await call('POST', '/v1/pause', { until: '2026-12-03' })).statusCode).toBe(200);
      expect(await ticks('05:20:00', '05:45:00')).toEqual([]);
    });

    it('a pause that ends on the evening’s service day does not hold it', async () => {
      await lateEvening();
      clock.set('2026-11-30T15:00:00Z');
      expect((await call('POST', '/v1/pause', { until: DATE })).statusCode).toBe(200);
      expect(await ticks('03:45:00', '03:55:00')).toEqual([`03:50:00 ${DIGEST}`]);
      expect(await ticks('05:20:00', '05:45:00')).toEqual([`05:25:00 ${WARNING}`]);
    });

    it('quiet hours from midnight: logged as held, not pushed', async () => {
      await lateEvening();
      await settings({ quiet_hours: { start_secs: 0, end_secs: 7 * 3600 } });
      expect(await ticks('03:45:00', '03:55:00')).toEqual([`03:50:00 ${DIGEST}`]);
      expect(await ticks('05:20:00', '05:45:00')).toEqual([]);
      expect(await logRows()).toContainEqual({
        kind: 'return',
        sequence: 1,
        status: 'suppressed',
        error: 'quiet_hours',
      });
    });

    it('the daily cap already reached: logged as held, not pushed', async () => {
      await lateEvening();
      await ticks('03:45:00', '03:55:00');
      const real = newNotifier();
      monitor = newMonitor({
        send: (n) => real.send(n),
        pushesSentToday: () => Promise.resolve(MAX_PER_DAY),
      });
      expect(await ticks('05:20:00', '05:45:00')).toEqual([]);
      expect(await logRows()).toContainEqual({
        kind: 'return',
        sequence: 1,
        status: 'suppressed',
        error: 'cap',
      });
    });

    it('the last bus cancelled: says so instead of pointing to it', async () => {
      await lateEvening();
      await ticks('03:45:00', '03:55:00');
      live = {
        at: (trip, date, seq) =>
          trip === '2317777' && date.toString() === DATE && seq === 10
            ? { kind: 'canceled' }
            : { kind: 'none' },
      };
      expect(await ticks('05:20:00', '05:45:00')).toEqual([`05:25:00 ${WARNING}`]);
      expect(push.sent.at(-1)?.body).toBe(
        'Route 13 at 12:46 from Delaware Hall SB is cancelled. Open the app for options.',
      );
    });

    it('two late blocks: only the later one warns', async () => {
      await settings({ home_gap_min: 30 });
      // 22:00–22:40 (leave-by 119.5 min later: late) and 23:20–23:50, 40 min apart.
      await addClass({ ...LATE_CLASS, end_secs: 22 * 3600 + 40 * 60 });
      await addClass({
        ...LATE_CLASS,
        start_secs: 23 * 3600 + 20 * 60,
        end_secs: 23 * 3600 + 50 * 60,
      });
      await planner.replan(dev.id);
      await outboundDone();
      expect(await returns()).toHaveLength(2);
      expect(await ticks('03:25:00', '04:45:00')).toEqual([
        `03:30:00 ${DIGEST}`,
        `04:40:00 ${DIGEST}`,
      ]);
      expect(await ticks('05:20:00', '05:45:00')).toEqual([`05:25:00 ${WARNING}`]);
      // The warning is the later block's (class ends 23:50 = 04:50Z).
      const warned = await pool.query<{ target_at: Date }>(
        'select target_at from commute_plans where id = $1',
        [push.sent.at(-1)?.data?.plan_id],
      );
      expect(warned.rows[0]?.target_at.toISOString()).toBe('2026-12-02T04:50:00.000Z');
      expect((await logRows()).filter((r) => r.sequence === 1)).toHaveLength(1);
    });

    it('a class moved earlier before the evening (re-planned): not a late day, no warning', async () => {
      const id = await lateEvening();
      const res = await call('PUT', `/v1/schedule-items/${id}`, {
        ...LATE_CLASS,
        start_secs: 19 * 3600,
        end_secs: 20 * 3600,
      });
      expect(res.statusCode).toBe(200);
      await planner.replan(dev.id);
      await outboundDone();
      expect(await ticks('00:45:00', '00:55:00')).toEqual([`00:50:00 ${DIGEST}`]);
      expect(await ticks('05:20:00', '05:45:00')).toEqual([]);
    });
  },
);
