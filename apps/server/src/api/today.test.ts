import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadStandInStops } from '@bustle/campus/stand-in';
import { indexLive, NO_LIVE } from '@bustle/gtfs/live';
import type { RtStopUpdate, TripUpdatesFeed } from '@bustle/gtfs/rt';
import { TodayResponse } from '@bustle/shared';
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import { createMonitor, type Monitor } from '../engine/monitor-loop.ts';
import { createPlanner, type Planner } from '../engine/planner.ts';
import { createTimetables } from '../engine/timetables.ts';
import { sha256 } from '../feeds/capture.ts';
import { dbArchive } from '../feeds/static-refresh.ts';
import { createNotifier } from '../notify/notifier.ts';
import { fakePush, silent } from '../notify/testing.ts';
import {
  apiApp,
  createDevice,
  FIXTURE_ZIP,
  loadFixtureFeed,
  SAMPLE_ITEM,
  testClock,
} from './testing.ts';
import type { TestDevice } from './testing.ts';

// What GET /v1/today says about the live monitor (DECISIONS 2026-11-26 "Live data in /v1/today").
// The student must never see a timetabled time as live (§5.5), and the screen must say what the
// push said. Real LTC route 13 (fixture ltc/2026-11-24), Tuesday 2026-12-01, the commute of
// monitor-loop.test.ts: home RICHQUEE (walk 4), class 9:30 EST (14:30Z).
//   primary 2317793 dep 13:48Z → §5.3 leave 13:43Z (dep − 4 − 1), door arrival 14:07Z
//   backup  2317794 dep 14:03Z → leave 13:58Z
const CLASS = {
  ...SAMPLE_ITEM,
  weekdays: [2],
  first_date: '2026-11-30',
  last_date: '2026-12-11',
};
const PRIMARY = '2317793';
const BACKUP = '2317794';
const DATE = Temporal.PlainDate.from('2026-12-01');
const at = (hms: string) => Temporal.Instant.from(`2026-12-01T${hms}Z`);

describe('TodayResponse schema', () => {
  const option = {
    kind: 'direct',
    leave_at: '2026-12-01T13:44:00Z',
    door_arrival_at: '2026-12-01T14:07:00Z',
    legs: [
      {
        trip_id: PRIMARY,
        route_id: '13',
        service_date: '2026-12-01',
        from_stop_id: 'A',
        to_stop_id: 'B',
        depart_at: '2026-12-01T13:48:00Z',
        arrive_at: '2026-12-01T14:00:00Z',
      },
    ],
  };
  const forecast = {
    trip_id: PRIMARY,
    departs_at: '2026-12-01T13:48:00Z',
    leave_at: '2026-12-01T13:43:00Z',
    door_arrival_at: '2026-12-01T14:07:00Z',
    problem: null,
    time_source: 'scheduled',
    scheduled_reason: 'no_live_data',
  };
  const commute = {
    id: crypto.randomUUID(),
    item_id: crypto.randomUUID(),
    kind: 'outbound',
    state: 'MONITORING',
    target_at: '2026-12-01T14:20:00Z',
    leave_at: '2026-12-01T13:44:00Z',
    primary: option,
    backup: null,
    safe: null,
    walk_instead_minutes: null,
    next: [],
    last_bus: null,
  };
  const body = (c: object) => ({
    date: '2026-12-01',
    times: 'scheduled',
    campus_data: 'stand_in',
    commutes: [c],
  });
  const monitor = (f: object) => ({
    phase: 'MONITORING',
    told: null,
    primary: option,
    backup: null,
    forecast: { as_of: '2026-12-01T13:00:00Z', realtime_as_of: null, primary: f, backup: null },
  });

  it('still accepts an answer without `monitor` (a server from before it)', () => {
    expect(TodayResponse.safeParse(body(commute)).success).toBe(true);
  });
  it('accepts a timetabled forecast that says why, and a live one that does not', () => {
    expect(TodayResponse.safeParse(body({ ...commute, monitor: monitor(forecast) })).success).toBe(
      true,
    );
    const live = { ...forecast, time_source: 'live', scheduled_reason: null };
    expect(TodayResponse.safeParse(body({ ...commute, monitor: monitor(live) })).success).toBe(
      true,
    );
  });
  it('rejects a timetabled time without a reason, and a live time with one', () => {
    for (const f of [
      { ...forecast, scheduled_reason: null },
      { ...forecast, time_source: 'live' },
      { ...forecast, time_source: 'predicted', scheduled_reason: null },
    ]) {
      expect(TodayResponse.safeParse(body({ ...commute, monitor: monitor(f) })).success).toBe(
        false,
      );
    }
  });
  it('rejects a phase the monitor does not report (PLANNED is shown as monitor: null)', () => {
    const m = { ...monitor(forecast), phase: 'PLANNED' };
    expect(TodayResponse.safeParse(body({ ...commute, monitor: m })).success).toBe(false);
  });
});

describe.skipIf(testDatabaseUrl === undefined)(
  'GET /v1/today: the live monitor (Postgres)',
  { timeout: 120_000 },
  () => {
    let pool: pg.Pool;
    const clock = testClock('2026-12-01T12:00:00Z');
    let app: FastifyInstance;
    let planner: Planner;
    let monitor: Monitor;
    /** What the poller would hold: the API's feed. */
    let feed: TripUpdatesFeed | null = null;
    let dev: TestDevice;
    let planId: string;
    /** stop_sequence of RICHQUEE on each trip, from the stored plan. */
    let seq: Record<string, number>;

    beforeAll(async () => {
      pool = await freshTestPool();
      await loadFixtureFeed(pool);
      await dbArchive(pool).put(sha256(FIXTURE_ZIP), FIXTURE_ZIP, {
        fetchedAt: '2026-11-24T12:00:00Z',
        lastModified: null,
      });
      const timetables = createTimetables(pool);
      planner = createPlanner(
        { pool, timetables, campusStops: loadStandInStops(), clock: clock.clock },
        silent,
      );
      app = apiApp(pool, clock.clock, undefined, undefined, undefined, () => feed);
      await app.ready();
    });
    afterAll(async () => {
      await app.close();
      await pool.end();
    });

    /** A monitor reading the same feed as the API, with the poller's staleness rule. */
    const newMonitor = () =>
      createMonitor({
        pool,
        timetables: createTimetables(pool),
        campusStops: loadStandInStops(),
        notifier: createNotifier({
          pool,
          push: fakePush().client,
          clock: clock.clock,
          log: silent,
        }),
        clock: clock.clock,
        live: () =>
          feed === null || clock.clock().since(feed.timestamp).total('seconds') > 120
            ? NO_LIVE
            : indexLive(feed),
        log: silent,
      });

    async function setup(): Promise<{ dev: TestDevice; planId: string }> {
      const d = await createDevice(app);
      const call = (method: 'PUT' | 'POST', url: string, payload: object) =>
        app.inject({ method, url, headers: d.headers, payload });
      expect(
        (await call('PUT', '/v1/places', { places: [{ stop_id: 'RICHQUEE' }] })).statusCode,
      ).toBe(200);
      expect(
        (
          await call('PUT', '/v1/devices/me/push-token', {
            push_token: `ExponentPushToken[${d.id}]`,
            platform: 'ios',
          })
        ).statusCode,
      ).toBe(204);
      expect((await call('POST', '/v1/schedule-items', CLASS)).statusCode).toBe(201);
      await planner.replan(d.id);
      const res = await pool.query<{ id: string }>(
        `select id from commute_plans where device_id = $1 and kind = 'outbound'`,
        [d.id],
      );
      const id = res.rows[0]?.id;
      if (id === undefined) throw new Error('no outbound plan');
      return { dev: d, planId: id };
    }

    beforeEach(async () => {
      clock.set('2026-12-01T12:00:00Z');
      feed = null;
      monitor = newMonitor();
      ({ dev, planId } = await setup());
      const plan = await pool.query<{ p: string; b: string }>(
        `select plan #>> '{primary,legs,0,fromSeq}' as p, plan #>> '{backup,option,legs,0,fromSeq}' as b
           from commute_plans where id = $1`,
        [planId],
      );
      seq = { [PRIMARY]: Number(plan.rows[0]?.p), [BACKUP]: Number(plan.rows[0]?.b) };
    });

    async function today(who = dev) {
      const res = await app.inject({ url: '/v1/today', headers: who.headers });
      expect(res.statusCode).toBe(200);
      return TodayResponse.parse(res.json());
    }
    async function outbound(who = dev) {
      const c = (await today(who)).commutes.find((x) => x.kind === 'outbound');
      if (c === undefined) throw new Error('no outbound commute');
      return c;
    }
    async function tickAt(hms: string) {
      clock.set(at(hms).toString());
      await monitor.tick();
    }

    /** A Trip Updates feed with header time `ts` and these trips at the home stop. */
    function setFeed(
      ts: string,
      trips: { tripId: string; departs?: string; canceled?: boolean; skipped?: boolean }[],
    ) {
      feed = {
        timestamp: at(ts),
        rejected: 0,
        trips: trips.map((t) => {
          const time = t.departs === undefined ? null : { time: at(t.departs), scheduled: null };
          const stop: RtStopUpdate = {
            stopSequence: seq[t.tripId] ?? -1,
            stopId: 'RICHQUEE',
            skipped: t.skipped ?? false,
            arrival: time,
            departure: time,
          };
          return {
            tripId: t.tripId,
            routeId: '13',
            directionId: null,
            startDate: DATE,
            relationship: t.canceled === true ? 'CANCELED' : 'SCHEDULED',
            hasVehicle: true,
            stops: t.canceled === true ? [] : [stop],
          };
        }),
      };
    }

    it('before monitoring starts: the timetabled plan, monitor null', async () => {
      const c = await outbound();
      expect(c.state).toBe('PLANNED');
      expect(c.monitor).toBeNull();
      expect(c.primary?.legs[0]?.trip_id).toBe(PRIMARY);
      const ret = (await today()).commutes.find((x) => x.kind === 'return');
      expect(ret?.monitor).toBeNull();
    });

    it('monitoring with a fresh prediction: live, 3 min late, leave time moved with it', async () => {
      await tickAt('12:45:00');
      clock.set(at('13:00:00').toString());
      setFeed('12:59:40', [{ tripId: PRIMARY, departs: '13:51:00' }]);
      const c = await outbound();
      expect(c.state).toBe('MONITORING');
      // The plan fields keep their meaning: the timetable.
      expect(c.primary?.legs[0]?.depart_at).toBe('2026-12-01T13:48:00Z');
      expect(c.monitor).toEqual({
        phase: 'MONITORING',
        told: null,
        primary: c.primary,
        backup: c.backup,
        forecast: {
          as_of: '2026-12-01T13:00:00Z',
          realtime_as_of: '2026-12-01T12:59:40Z',
          primary: {
            trip_id: PRIMARY,
            time_source: 'live',
            scheduled_reason: null,
            departs_at: '2026-12-01T13:51:00Z',
            leave_at: '2026-12-01T13:46:00Z',
            door_arrival_at: '2026-12-01T14:10:00Z',
            problem: null,
          },
          backup: {
            trip_id: BACKUP,
            time_source: 'scheduled',
            scheduled_reason: 'no_live_data',
            departs_at: '2026-12-01T14:03:00Z',
            leave_at: '2026-12-01T13:58:00Z',
            door_arrival_at: expect.any(String) as string,
            problem: null,
          },
        },
      });
    });

    it('a stale feed is never shown as live, even with a prediction in it', async () => {
      await tickAt('12:45:00');
      clock.set(at('13:00:00').toString());
      setFeed('12:57:59', [{ tripId: PRIMARY, departs: '13:51:00' }]); // 121 s old
      const f = (await outbound()).monitor?.forecast;
      expect(f?.realtime_as_of).toBeNull();
      expect(f?.primary).toMatchObject({
        time_source: 'scheduled',
        scheduled_reason: 'feed_stale',
        departs_at: '2026-12-01T13:48:00Z',
        leave_at: '2026-12-01T13:43:00Z',
      });
      // Exactly at the threshold it is still fresh (the poller's rule: stale when > 120 s).
      setFeed('12:58:00', [{ tripId: PRIMARY, departs: '13:51:00' }]);
      expect((await outbound()).monitor?.forecast.primary.time_source).toBe('live');
    });

    it('no feed at all, and a fresh feed without this bus, say so', async () => {
      await tickAt('12:45:00');
      expect((await outbound()).monitor?.forecast.primary).toMatchObject({
        time_source: 'scheduled',
        scheduled_reason: 'feed_unavailable',
        departs_at: '2026-12-01T13:48:00Z',
      });
      setFeed('12:45:00', [{ tripId: '9999999', departs: '13:00:00' }]);
      expect((await outbound()).monitor?.forecast).toMatchObject({
        realtime_as_of: '2026-12-01T12:45:00Z',
        primary: { time_source: 'scheduled', scheduled_reason: 'no_live_data' },
      });
    });

    it('heads-up and leave now: the phase and what the student was told', async () => {
      await tickAt('12:45:00');
      await tickAt('13:33:00');
      expect((await outbound()).monitor).toMatchObject({
        phase: 'HEADS_UP_SENT',
        told: { leave_at: '2026-12-01T13:43:00Z', trip_id: PRIMARY },
      });
      await tickAt('13:43:00');
      const c = await outbound();
      expect(c.state).toBe('LEAVE_SENT');
      expect(c.monitor?.phase).toBe('LEAVE_SENT');
      await tickAt('13:54:00'); // 6 min after the departure, no sign of it: done
      expect((await outbound()).monitor).toMatchObject({
        phase: 'DONE',
        told: { trip_id: PRIMARY },
      });
    });

    it('cancelled: shown at once, switched on the next poll, then the new bus is watched', async () => {
      await tickAt('12:45:00');
      await tickAt('13:33:00');
      clock.set(at('13:34:00').toString());
      setFeed('13:34:00', [{ tripId: PRIMARY, canceled: true }]);
      // Before the monitor's next tick: the API already says the bus is cancelled.
      expect((await outbound()).monitor?.forecast.primary).toMatchObject({
        trip_id: PRIMARY,
        problem: 'canceled',
        time_source: 'scheduled',
      });
      // The monitor waits for a second poll before switching (a one-feed glitch must not move
      // the student; DECISIONS 2026-12-02); the screen keeps showing the problem meanwhile.
      await monitor.tick();
      expect((await outbound()).monitor).toMatchObject({
        phase: 'HEADS_UP_SENT',
        told: { trip_id: PRIMARY },
        forecast: { primary: { trip_id: PRIMARY, problem: 'canceled' } },
      });
      await tickAt('13:34:30');
      const c = await outbound();
      expect(c.monitor).toMatchObject({
        phase: 'REPLANNED',
        told: { trip_id: BACKUP, leave_at: '2026-12-01T13:58:00Z' },
        forecast: { primary: { trip_id: BACKUP, problem: null } },
      });
      expect(c.monitor?.primary.legs[0]?.trip_id).toBe(BACKUP);
    });

    it('a skipped boarding stop is reported', async () => {
      await tickAt('12:45:00');
      setFeed('12:45:00', [{ tripId: PRIMARY, departs: '13:48:00', skipped: true }]);
      expect((await outbound()).monitor?.forecast.primary.problem).toBe('skipped');
    });

    describe('a pending intent (crash between send and save)', () => {
      /** Write an intent to switch to the backup with an update, after the heads-up. */
      async function intendSwitch(logged: boolean) {
        await tickAt('12:45:00');
        await tickAt('13:33:00');
        const row = await pool.query<{
          monitor: Record<string, unknown>;
          plan: Record<string, unknown>;
        }>('select monitor, plan from commute_plans where id = $1', [planId]);
        const { monitor: m, plan } = row.rows[0] ?? { monitor: {}, plan: {} };
        const backup = (plan.backup as { option: unknown }).option;
        const pending = {
          kind: 'update',
          sequence: 0,
          state: {
            phase: 'REPLANNED',
            sent: 2,
            counts: { heads_up: 1, leave_now: 0, update: 1, no_route: 0 },
            told: { leaveAt: '2026-12-01T13:58:00Z', tripId: BACKUP },
          },
          plan: { ...plan, primary: backup, backup: null, safe: null },
        };
        await pool.query('update commute_plans set monitor = $2 where id = $1', [
          planId,
          JSON.stringify({ ...m, pending }),
        ]);
        if (logged) {
          await pool.query(
            `insert into notification_log (plan_id, kind, sequence, device_id, created_at, status)
             values ($1, 'update', 0, $2, '2026-12-01T13:34:00Z', 'sent')`,
            [planId, dev.id],
          );
        }
        clock.set(at('13:34:00').toString());
      }

      it('not sent (no log row): the state in force, the old bus', async () => {
        await intendSwitch(false);
        const c = await outbound();
        expect(c.monitor).toMatchObject({
          phase: 'HEADS_UP_SENT',
          told: { trip_id: PRIMARY, leave_at: '2026-12-01T13:43:00Z' },
          forecast: { primary: { trip_id: PRIMARY } },
        });
        expect(c.monitor?.primary.legs[0]?.trip_id).toBe(PRIMARY);
        expect(c.monitor?.backup?.option.legs[0]?.trip_id).toBe(BACKUP);
      });

      it('sent (log row): what the student was told, the new bus', async () => {
        await intendSwitch(true);
        const c = await outbound();
        expect(c.state).toBe('HEADS_UP_SENT'); // the row's column lags until the next save
        expect(c.monitor).toMatchObject({
          phase: 'REPLANNED',
          told: { trip_id: BACKUP, leave_at: '2026-12-01T13:58:00Z' },
          backup: null,
          forecast: { primary: { trip_id: BACKUP }, backup: null },
        });
        expect(c.monitor?.primary.legs[0]?.trip_id).toBe(BACKUP);
      });
    });

    it("one device never sees another's monitor state", async () => {
      const other = await setup();
      await tickAt('12:45:00');
      await tickAt('13:33:00');
      const mine = await today();
      const theirs = await today(other.dev);
      expect(mine.commutes.map((c) => c.id)).not.toContain(other.planId);
      expect(theirs.commutes.map((c) => c.id)).not.toContain(planId);
      expect(theirs.commutes.find((c) => c.id === other.planId)?.monitor?.phase).toBe(
        'HEADS_UP_SENT',
      );
      expect(mine.commutes.filter((c) => c.monitor !== null)).toHaveLength(1);
    });

    it('a skipped commute shows no monitor, even with monitor state stored', async () => {
      await tickAt('12:45:00');
      await pool.query(`update commute_plans set state = 'SKIPPED' where id = $1`, [planId]);
      expect((await outbound()).monitor).toBeNull();
    });
  },
);
