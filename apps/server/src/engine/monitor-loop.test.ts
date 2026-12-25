import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NO_LIVE, type LiveIndex } from '@busward/gtfs/live';
import type { WeatherForecast } from '@busward/gtfs/weather';
import { MissedResponse, TodayResponse } from '@busward/shared';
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
import type { CampusStops } from './campus-stops.ts';
import { createMonitor, type Monitor } from './monitor-loop.ts';
import { loadDue, save } from './monitor-store.ts';
import { createPlanner, type Planner } from './planner.ts';
import { createTimetables } from './timetables.ts';

// Real LTC route 13 (fixture ltc/2026-11-24, schedule from 2026-11-29), Tuesday 2026-12-01, the
// same commute as plan-device.test.ts: home RICHQUEE (default walk 4), class 9:30 (EST = UTC−5).
//   primary 2317793 dep 08:48 (13:48Z) → §5.3 leave_at = 8:48 − 4 − 1 = 8:43 (13:43Z),
//           heads-up 10 min before = 13:33Z; done 5 min after departure with no live data.
//   backup  2317794 dep 09:03 (14:03Z) → leave_at 13:58Z (scheduled leave, no margin: 13:59Z).
const CLASS = {
  ...SAMPLE_ITEM,
  weekdays: [2],
  start_secs: 9 * 3600 + 30 * 60,
  end_secs: 10 * 3600 + 20 * 60,
  first_date: '2026-11-30',
  last_date: '2026-12-11',
};
const TOKEN = 'ExponentPushToken[monitor-test]';

describe.skipIf(testDatabaseUrl === undefined)(
  'live monitor (Postgres)',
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
    let planId: string;

    const newNotifier = () =>
      createNotifier({ pool, push: push.client, clock: clock.clock, log: silent });
    const newMonitor = (
      notifier: Pick<Notifier, 'send' | 'pushesSentToday'> = newNotifier(),
      campusStops: CampusStops = standInCampusStops(),
      weather?: () => WeatherForecast | null,
    ) =>
      createMonitor({
        pool,
        timetables: createTimetables(pool),
        campusStops,
        notifier,
        clock: clock.clock,
        live: () => live,
        log: silent,
        ...(weather === undefined ? {} : { weather }),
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

    const call = (method: 'GET' | 'PUT' | 'POST', url: string, payload?: object, who = dev) =>
      app.inject({ method, url, headers: who.headers, ...(payload ? { payload } : {}) });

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
        (await call('PUT', '/v1/devices/me/push-token', { push_token: TOKEN, platform: 'ios' }))
          .statusCode,
      ).toBe(204);
      expect((await call('POST', '/v1/schedule-items', CLASS)).statusCode).toBe(201);
      await planner.replan(dev.id);
      const out = (await today()).commutes.find((c) => c.kind === 'outbound');
      if (out === undefined) throw new Error('no outbound plan');
      planId = out.id;
    });

    async function today() {
      return TodayResponse.parse((await call('GET', '/v1/today')).json());
    }
    const outbound = async () => (await today()).commutes.find((c) => c.id === planId);

    /** Tick every 30 s from `from` to `to` (UTC times on 2026-12-01), with `m` (default: monitor). */
    async function ticks(from: string, to: string, m: Monitor = monitor) {
      const pushed: string[] = [];
      for (
        let t = Temporal.Instant.from(`2026-12-01T${from}Z`);
        Temporal.Instant.compare(t, Temporal.Instant.from(`2026-12-01T${to}Z`)) <= 0;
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
        await pool.query<{ kind: string; sequence: number; status: string }>(
          `select kind, sequence, status from notification_log where plan_id = $1
          order by created_at, kind`,
          [planId],
        )
      ).rows;

    it('a normal morning: heads-up at 8:33, leave now at 8:43, then done', async () => {
      expect(await ticks('12:30:00', '14:00:00')).toEqual([
        '13:33:00 Leave in 10 min',
        '13:43:00 Leave now',
      ]);
      const [headsUp, leave] = push.sent;
      expect(headsUp).toMatchObject({ to: TOKEN, channelId: 'digests' });
      expect(headsUp?.body).toBe(
        'Route 13 at 8:48 from Richmond at Queens NB · scheduled time, no live data · arrive UCC 9:07'.replace(
          'UCC',
          SAMPLE_ITEM.building_code,
        ),
      );
      expect(leave).toMatchObject({
        channelId: 'leave-alerts',
        ttl: 120,
        interruptionLevel: 'time-sensitive',
        categoryId: 'leave_now',
        data: { plan_id: planId, kind: 'leave_now' },
      });
      // "I missed it" only once the student has been told to leave (§5.3).
      expect(headsUp).not.toHaveProperty('categoryId');
      expect(await logRows()).toEqual([
        { kind: 'heads_up', sequence: 0, status: 'sent' },
        { kind: 'leave_now', sequence: 0, status: 'sent' },
      ]);
      expect((await outbound())?.state).toBe('DONE');
    });

    it('snow in the forecast (P2-5): a minute earlier, says why, and stays fixed after a restart', async () => {
      // Hours as ECCC gives them (UTC hour starts, likelihood %), snow all morning.
      const snow: WeatherForecast = {
        issuedAt: Temporal.Instant.from('2026-12-01T10:00:00Z'),
        hours: ['12', '13', '14', '15'].map((h) => ({
          at: Temporal.Instant.from(`2026-12-01T${h}:00:00Z`),
          precip: 'snow' as const,
          chancePct: 80,
        })),
      };
      const withSnow = newMonitor(undefined, undefined, () => snow);
      // Walk 4 → 5 min: leave_at 8:42 (13:42Z), heads-up 13:32Z.
      expect(await ticks('12:30:00', '13:35:00', withSnow)).toEqual(['13:32:00 Leave in 10 min']);
      expect(push.sent[0]?.body).toMatch(/ · \+\d+ min walking for snow$/);
      const c = await outbound();
      expect(c?.weather).toMatchObject({ precip: 'snow' });
      expect(c?.monitor?.forecast.primary.leave_at).toBe('2026-12-01T13:42:00Z');
      // A new process with no forecast at all: the buffer told to the student stands.
      expect(await ticks('13:35:30', '14:00:00', newMonitor())).toEqual(['13:42:00 Leave now']);
      expect(push.sent[1]?.body).not.toContain('walking for');
    });

    describe('a stored commute that cannot be read (security review F6)', () => {
      /** Break this device's commute of `kind`, then add a second, healthy device. */
      async function breakOne(kind: 'outbound' | 'return', path: string) {
        const broken = await pool.query<{ id: string }>(
          `update commute_plans set plan = plan #- $3::text[]
            where device_id = $1 and kind = $2 returning id`,
          [dev.id, kind, path],
        );
        const good = await createDevice(app);
        const put = async (method: 'PUT' | 'POST', url: string, payload: object) => {
          expect((await call(method, url, payload, good)).statusCode).toBeLessThan(300);
        };
        await put('PUT', '/v1/places', { places: [{ stop_id: 'RICHQUEE' }] });
        await put('PUT', '/v1/devices/me/push-token', {
          push_token: GOOD_TOKEN,
          platform: 'ios',
        });
        await put('POST', '/v1/schedule-items', CLASS);
        await planner.replan(good.id);
        return broken.rows[0]?.id;
      }
      const GOOD_TOKEN = 'ExponentPushToken[monitor-good]';
      function loggingMonitor() {
        const errors: object[] = [];
        const m = createMonitor({
          pool,
          timetables: createTimetables(pool),
          campusStops: standInCampusStops(),
          notifier: newNotifier(),
          clock: clock.clock,
          live: () => live,
          log: {
            ...silent,
            error: (obj: object) => {
              errors.push(obj);
            },
          },
        });
        return { m, errors };
      }

      it('is logged by id, and the other students still get their alerts', async () => {
        const id = await breakOne('outbound', '{primary,legs}');
        const { m, errors } = loggingMonitor();
        expect(await ticks('13:32:30', '13:44:00', m)).toEqual([
          '13:33:00 Leave in 10 min',
          '13:43:00 Leave now',
        ]);
        expect(push.sent.every((s) => s.to === GOOD_TOKEN)).toBe(true);
        expect(errors).toContainEqual(expect.objectContaining({ planId: id, kind: 'outbound' }));
        // Put it out of the way of the tests after this one.
        await pool.query('delete from commute_plans where id = $1', [id]);
      });

      it('a broken trip home does not hold up other trips home', async () => {
        const id = await breakOne('return', '{next}');
        const { m, errors } = loggingMonitor();
        expect(await ticks('15:09:30', '15:10:30', m)).toEqual(['15:10:00 Buses home after class']);
        expect(push.sent[0]?.to).toBe(GOOD_TOKEN);
        expect(errors).toContainEqual(expect.objectContaining({ planId: id, kind: 'return' }));
        await pool.query('delete from commute_plans where id = $1', [id]);
      });

      it('a loader that fails outright leaves the others and the position clean-up running', async () => {
        await pool.query(
          `insert into trip_positions (plan_id, device_id, lat, lon, accuracy_m, recorded_at,
             received_at) values ($1, $2, 43, -81, 10, '2026-12-01T10:00Z', '2026-12-01T10:00Z')`,
          [planId, dev.id],
        );
        // Only the last-bus loader reads the skips table.
        await pool.query('alter table skips rename to gone');
        try {
          const { m, errors } = loggingMonitor();
          expect(await ticks('13:33:00', '13:33:00', m)).toEqual(['13:33:00 Leave in 10 min']);
          expect(errors).toContainEqual(expect.objectContaining({ kind: 'last_bus' }));
          await ticks('14:30:00', '14:30:00', m); // after the planned arrival
          const left = await pool.query('select 1 from trip_positions where plan_id = $1', [
            planId,
          ]);
          expect(left.rows).toEqual([]);
        } finally {
          await pool.query('alter table gone rename to skips');
        }
      });
    });

    it('a position over 24 h old goes within one tick, even when ended trips cannot be cleaned up (F9)', async () => {
      const addPosition = (id: string, receivedAt: string) =>
        pool.query(
          `insert into trip_positions (plan_id, device_id, lat, lon, accuracy_m, recorded_at,
             received_at) values ($1, $2, 43, -81, 10, $3, $3)`,
          [id, dev.id, receivedAt],
        );
      // Both commutes are still monitored, so only the age rule can delete their positions, and
      // the unreadable arrival makes the ended-trip clean-up throw.
      const other = await pool.query<{ id: string }>(
        `update commute_plans set kind = 'outbound', state = 'PLANNED',
             service_date = service_date + 7,
             plan = '{"primary":{"doorArrivalAt":"bad"}}'
          where device_id = $1 and kind = 'return' returning id`,
        [dev.id],
      );
      const otherId = other.rows[0]?.id;
      if (otherId === undefined) throw new Error('no return plan');
      try {
        await addPosition(planId, '2026-11-30T12:59:59Z');
        await addPosition(otherId, '2026-11-30T13:00:01Z');
        await ticks('13:00:00', '13:00:00');
        const left = await pool.query<{ plan_id: string }>(
          'select plan_id from trip_positions where plan_id = any($1)',
          [[planId, otherId]],
        );
        expect(left.rows).toEqual([{ plan_id: otherId }]);
      } finally {
        await pool.query('delete from commute_plans where id = $1', [otherId]);
      }
    });

    it('a restart mid-commute resumes from the database: no repeat, nothing missed', async () => {
      const first = await ticks('13:00:00', '13:35:00');
      const after = await ticks('13:38:00', '14:00:00', newMonitor()); // new process, 3 min gap
      expect([...first, ...after]).toEqual(['13:33:00 Leave in 10 min', '13:43:00 Leave now']);
    });

    it('a crash between sending and saving does not send twice', async () => {
      await ticks('13:00:00', '13:32:30');
      const saved = await pool.query(
        'select state, monitor, updated_at from commute_plans where id = $1',
        [planId],
      );
      await ticks('13:33:00', '13:33:00'); // heads-up sent and saved
      // Put the row back as if the save after sending had never happened.
      const s = saved.rows[0] as { state: string; monitor: unknown; updated_at: Date };
      await pool.query(
        'update commute_plans set state = $2, monitor = $3, updated_at = $4 where id = $1',
        [planId, s.state, JSON.stringify(s.monitor), s.updated_at],
      );
      expect(await ticks('13:33:30', '13:40:00')).toEqual([]);
      expect(push.sent.map((m) => m.title)).toEqual(['Leave in 10 min']);
      expect((await outbound())?.state).toBe('HEADS_UP_SENT');
    });

    /**
     * A process that dies on this test's first message of `kind`: just before sending it, or
     * just after (before saving). The tick catches the error, as a crash would leave things.
     * Earlier tests' commutes are due too, so the crash is keyed to this test's plan.
     */
    function crashingOn(kind: string, when: 'before' | 'after') {
      const real = newNotifier();
      let armed = true;
      return newMonitor({
        pushesSentToday: (d, date) => real.pushesSentToday(d, date),
        async send(n) {
          if (!armed || n.kind !== kind || n.planId !== planId) return real.send(n);
          armed = false;
          if (when === 'after') await real.send(n);
          throw new Error(`crash ${when} sending ${kind}`);
        },
      });
    }

    it('a crash after "leave now", then the bus predicted 2:50 earlier: no contradiction', async () => {
      // As real trip 2386523 (replay.test.ts): leave now goes at 13:43; the process dies before
      // saving LEAVE_SENT. The next prediction puts the bus at 8:45:10 (leave_at 13:40:10), more
      // than a minute past. Resumed as LEAVE_SENT, the student is on the way: nothing to add.
      // From the old HEADS_UP_SENT it would be "too late", and the backup sent as an update.
      expect(await ticks('13:00:00', '13:43:00', crashingOn('leave_now', 'after'))).toEqual([
        '13:33:00 Leave in 10 min',
        '13:43:00 Leave now',
      ]);
      expect((await outbound())?.state).toBe('HEADS_UP_SENT'); // the save was lost
      const departAt = Temporal.Instant.from('2026-12-01T13:45:10Z');
      const arriveAt = Temporal.Instant.from('2026-12-01T13:58:10Z');
      live = {
        at: (trip) =>
          trip === '2317793'
            ? { kind: 'predicted', departAt, departScheduledAt: null, arriveAt }
            : { kind: 'none' },
      };
      expect(await ticks('13:43:30', '14:00:00', newMonitor())).toEqual([]);
      expect(await logRows()).toEqual([
        { kind: 'heads_up', sequence: 0, status: 'sent' },
        { kind: 'leave_now', sequence: 0, status: 'sent' },
      ]);
      const out = await outbound();
      expect(out?.state).toBe('DONE');
      expect(out?.primary?.legs[0]?.trip_id).toBe('2317793');
    });

    it('a crash after a bus-switch update resumes on the new bus: no second update', async () => {
      await ticks('13:00:00', '13:35:30');
      live = { at: (trip) => (trip === '2317793' ? { kind: 'canceled' } : { kind: 'none' }) };
      expect(await ticks('13:36:00', '13:36:00')).toEqual([]); // first seen; confirmed next poll
      expect(await ticks('13:36:30', '13:36:30', crashingOn('update', 'after'))).toEqual([
        '13:36:30 Route 13 at 8:48 is cancelled · Leave at 8:58',
      ]);
      expect((await outbound())?.primary?.legs[0]?.trip_id).toBe('2317793'); // not saved
      expect(await ticks('13:37:00', '14:00:00', newMonitor())).toEqual(['13:58:00 Leave now']);
      expect((await logRows()).map((r) => `${r.kind}#${String(r.sequence)}`)).toEqual([
        'heads_up#0',
        'update#0',
        'leave_now#0',
      ]);
      const out = await outbound();
      expect(out?.primary?.legs[0]?.trip_id).toBe('2317794');
      expect(out?.leave_at).toBe('2026-12-01T13:59:00Z');
    });

    it('a commute resumed after a crash catches up its stored state even with nothing to send', async () => {
      await ticks('13:00:00', '13:33:00', crashingOn('heads_up', 'after'));
      expect((await outbound())?.state).toBe('MONITORING'); // the save was lost
      expect(await ticks('13:33:30', '13:33:30', newMonitor())).toEqual([]);
      expect((await outbound())?.state).toBe('HEADS_UP_SENT');
    });

    it('a skip landing between load and send: nothing is sent, the skip stands', async () => {
      await ticks('13:00:00', '13:32:30');
      // The skip lands while the tick is between loading the commute and sending its heads-up.
      const real = newNotifier();
      const skipping = newMonitor({
        send: (n) => real.send(n),
        async pushesSentToday(d, date) {
          if (d !== dev.id) return real.pushesSentToday(d, date);
          await pool.query(`update commute_plans set state = 'SKIPPED' where id = $1`, [planId]);
          return real.pushesSentToday(d, date);
        },
      });
      expect(await ticks('13:33:00', '13:33:00', skipping)).toEqual([]);
      expect(await logRows()).toEqual([]);
      expect((await outbound())?.state).toBe('SKIPPED');
    });

    it('a crash after recording the intent, before sending: the alert goes on the next tick', async () => {
      expect(await ticks('13:00:00', '13:43:00', crashingOn('leave_now', 'before'))).toEqual([
        '13:33:00 Leave in 10 min',
      ]);
      expect(await ticks('13:43:30', '14:00:00', newMonitor())).toEqual(['13:43:30 Leave now']);
      expect((await outbound())?.state).toBe('DONE');
    });

    it('a bus cancelled after the heads-up: one update, the plan moves to the backup', async () => {
      await ticks('13:00:00', '13:35:30');
      live = { at: (trip) => (trip === '2317793' ? { kind: 'canceled' } : { kind: 'none' }) };
      // First seen at 13:36:00; switched on the next poll (DECISIONS 2026-12-02).
      expect(await ticks('13:36:00', '14:00:00')).toEqual([
        '13:36:30 Route 13 at 8:48 is cancelled · Leave at 8:58',
        '13:58:00 Leave now',
      ]);
      // The switch names a bus not yet to leave for: its own leave-now carries the button.
      expect(push.sent.map((m) => m.categoryId ?? null)).toEqual([null, null, 'leave_now']);
      const out = await outbound();
      expect(out?.primary?.legs[0]?.trip_id).toBe('2317794');
      expect(out?.leave_at).toBe('2026-12-01T13:59:00Z');
    });

    it('"I missed it": promotes the backup, says so once, then alerts for it', async () => {
      await ticks('13:00:00', '13:44:30');
      clock.set('2026-12-01T13:45:00Z');
      const res = await call('POST', `/v1/plans/${planId}/missed`);
      expect(res.statusCode).toBe(200);
      expect(MissedResponse.parse(res.json())).toEqual({
        id: planId,
        state: 'REPLANNED',
        leave_at: '2026-12-01T13:59:00Z',
      });
      expect(push.sent.at(-1)?.title).toBe('Next bus · Leave at 8:58');
      // Not yet time to leave for the next bus: no button until its own leave-now (§5.3).
      expect(push.sent.at(-1)).not.toHaveProperty('categoryId');
      expect(await ticks('13:45:30', '14:00:00')).toEqual(['13:58:00 Leave now']);
      expect(push.sent.at(-1)?.categoryId).toBe('leave_now');
      expect((await logRows()).map((r) => `${r.kind}#${String(r.sequence)}`)).toEqual([
        'heads_up#0',
        'leave_now#0',
        'update#0',
        'leave_now#1',
      ]);
    });

    it('the bus moves after "leave now": the update that replaces it keeps "I missed it", which works', async () => {
      expect(await ticks('13:00:00', '13:43:00')).toEqual([
        '13:33:00 Leave in 10 min',
        '13:43:00 Leave now',
      ]);
      // 2317793 now 5 min late: leave_at moves 5 min (≥ 3), so one update (§5.4).
      const departAt = Temporal.Instant.from('2026-12-01T13:53:00Z');
      const arriveAt = Temporal.Instant.from('2026-12-01T14:12:00Z');
      live = {
        at: (trip) =>
          trip === '2317793'
            ? { kind: 'predicted', departAt, departScheduledAt: null, arriveAt }
            : { kind: 'none' },
      };
      expect(await ticks('13:43:30', '13:43:30')).toEqual([
        '13:43:30 Route 13 now at 8:53 · 5 min late',
      ]);
      const [, leave, update] = push.sent;
      // Same slot as the leave-now it replaces, and the same button (DECISIONS 2026-12-07).
      expect(update).toMatchObject({
        categoryId: 'leave_now',
        collapseId: leave?.collapseId,
        data: { plan_id: planId, kind: 'update' },
      });
      // The route the button calls takes this plan.
      clock.set('2026-12-01T13:50:00Z');
      expect((await call('POST', `/v1/plans/${planId}/missed`)).statusCode).toBe(200);
    });

    it("re-plans with the campus stops of the class's own building", async () => {
      const asked: string[] = [];
      const inner = standInCampusStops();
      const recording: CampusStops = {
        ...inner,
        forIndex: (index) => {
          const stopsFor = inner.forIndex(index);
          return (code) => {
            asked.push(code);
            return stopsFor(code);
          };
        },
      };
      // Through to DONE, so later tests' loadDue does not pick up this commute.
      await ticks('13:00:00', '14:00:00', newMonitor(undefined, recording));
      expect((await outbound())?.state).toBe('DONE');
      // Earlier tests' devices may be due too; every one of them has a class at MC.
      expect(asked.length).toBeGreaterThan(0);
      expect(new Set(asked)).toEqual(new Set([SAMPLE_ITEM.building_code]));
    });

    it('a skip landing between load and save is never overwritten', async () => {
      await ticks('13:00:00', '13:32:30');
      clock.set('2026-12-01T13:33:00Z');
      const [loaded] = await loadDue(pool, clock.clock(), (id, err) => {
        throw new Error(`plan ${id} unreadable`, { cause: err });
      });
      if (loaded === undefined) throw new Error('commute not due');
      // The skip keeps updated_at as it was (same instant under a frozen clock): only the state
      // check can tell the row changed.
      await pool.query(`update commute_plans set state = 'SKIPPED' where id = $1`, [planId]);
      const next = { ...loaded.state, phase: 'HEADS_UP_SENT' as const };
      expect(await save(pool, loaded, next, loaded.watch, clock.clock())).toBe(false);
      expect((await outbound())?.state).toBe('SKIPPED');
      expect(await ticks('13:33:30', '13:50:00')).toEqual([]);
    });

    it('trip home: one digest 10 min before the class ends (10:20 → 15:10Z), never repeated', async () => {
      const pushed = await ticks('15:00:00', '15:40:00');
      expect(pushed).toEqual(['15:10:00 Buses home after class']);
      const digest = push.sent.find((m) => m.title === 'Buses home after class');
      expect(digest).toMatchObject({ channelId: 'digests', to: TOKEN });
      // A trip home is not outbound: the missed route would refuse it, so no button.
      expect(digest).not.toHaveProperty('categoryId');
      expect(digest?.body).toMatch(/^Route \d+ at \d{1,2}:\d{2} from /);
      expect(digest?.body).toContain('last bus');
      const back = (await today()).commutes.find((c) => c.kind === 'return');
      expect(back?.state).toBe('DONE');
      // A fresh process after the send does not repeat it.
      expect(await ticks('15:40:30', '15:45:00', newMonitor())).toEqual([]);
    });

    it('trip home first seen long after the class ended: expires silently', async () => {
      expect(await ticks('15:30:00', '15:31:00')).toEqual([]);
      const back = (await today()).commutes.find((c) => c.kind === 'return');
      expect(back?.state).toBe('EXPIRED');
    });

    it('"I missed it" on another device\'s plan is not found, and changes nothing', async () => {
      const other = await createDevice(app);
      const res = await call('POST', `/v1/plans/${planId}/missed`, undefined, other);
      expect(res.statusCode).toBe(404);
      expect(await monitor.missed(other.id, planId)).toEqual({ status: 'not_found' });
      expect(push.sent).toEqual([]);
      expect((await outbound())?.state).toBe('PLANNED');
    });
  },
);
