// Static feed swap mid-day (CLAUDE.md §4.1 last bullet, §5.6): when a newly loaded zip becomes
// the version in force, today's commutes are re-planned with its trip_ids, those already being
// monitored are moved to them (carry-over.ts), and the monitor keeps working with no lost or
// repeated alert. Wiring under test, as in main.ts: the static refresh reports
// `activeVersionChanged`, then `carryOverCommutes` and `planner.planAll(today)`; all of them and
// the monitor read the version in force through `createTimetables` (versionFor by service date).
//
// Data. Only one real LTC zip exists on this machine (the schedule in force from 2026-11-29;
// LTC has published no other since 2026-11-12), so no two real versions with matching live data
// can be had. Version B, the one swapped in, is the real fixture zip (ltc/2026-11-30, routes
// 02 and 13), and the live snapshots are its real matched capture from Monday 2026-11-30
// 18:47–18:52 Toronto. Version A, in force before the swap, is derived from B the way each new
// LTC zip differs from the last (§4.1 item 9: every trip_id renumbered): the same rows with "9"
// put before every trip_id and its own feed_version. Nothing else in A changes, so a commute
// planned on A takes the same buses as on B, under ids the live feed does not know.
//
// The commute is replay-matched.test.ts's "on time" case, so its alerts are known: class 19:40
// in "NS" (campus stop NATSCI only, walk 3), home DUNDADE2 walk 10. Planned: 2314261 (02)
// DUNDADE2 19:03 → NATSCI 19:27, backup 2314226 (19:18). leave_at 18:52 by the timetable.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadStandInStops } from '@busward/campus/stand-in';
import { indexLive, NO_LIVE, type LiveIndex } from '@busward/gtfs/live';
import { TodayResponse, transitDate } from '@busward/shared';
import { apiApp, createDevice, SAMPLE_ITEM, testClock, type TestDevice } from '../api/testing.ts';
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import { sha256, type Fetcher } from '../feeds/capture.ts';
import { loadStaticFeed } from '../feeds/static-loader.ts';
import { dbArchive, refreshStaticFeed } from '../feeds/static-refresh.ts';
import { createNotifier } from '../notify/notifier.ts';
import { fakePush, silent } from '../notify/testing.ts';
import { createCampusStops } from './campus-stops.ts';
import { carryOverCommutes, type CarryOverResult } from './carry-over.ts';
import { createMonitor, type Monitor, type MonitorDeps } from './monitor-loop.ts';
import { createPlanner, type Planner } from './planner.ts';
import { liveAt, loadSnapshots, pollsFrom, type Poll } from './replay.ts';
import { createTimetables, type Timetables } from './timetables.ts';

const SET = new URL('../../../../data/fixtures/ltc/2026-11-30', import.meta.url).pathname;
const B_ZIP = new Uint8Array(readFileSync(join(SET, 'static.zip')));
const B_VERSION = '2026 November_20261111';
const A_VERSION = 'test: B with every trip_id renumbered';

/** Version A: B with "9" before every trip_id (trips.txt, stop_times.txt) and its own name. */
function renumbered(zip: Uint8Array): Uint8Array {
  const files = unzipSync(zip);
  const edit = (name: string, fn: (text: string) => string) => {
    const f = files[name];
    if (f === undefined) throw new Error(`fixture has no ${name}`);
    files[name] = strToU8(fn(strFromU8(f)));
  };
  const column = (name: string, col: string) => {
    edit(name, (text) => {
      const [header = '', ...rows] = text.split('\n');
      const i = header.split(',').indexOf(col);
      if (i < 0) throw new Error(`${name} has no ${col}`);
      const out = rows.map((r) => {
        if (r.trim() === '') return r;
        const cells = r.split(',');
        cells[i] = `9${cells[i] ?? ''}`;
        return cells.join(',');
      });
      return [header, ...out].join('\n');
    });
  };
  column('trips.txt', 'trip_id');
  column('stop_times.txt', 'trip_id');
  edit('feed_info.txt', (text) => text.replace(B_VERSION, A_VERSION));
  return zipSync(files);
}
const A_ZIP = renumbered(B_ZIP);

const TOKEN = 'ExponentPushToken[feed-swap-test]';
const CLASS = {
  ...SAMPLE_ITEM,
  building_code: 'NS',
  weekdays: [1],
  start_secs: 19 * 3600 + 40 * 60,
  end_secs: 20 * 3600 + 30 * 60,
  first_date: '2026-11-30',
  last_date: '2026-11-30',
};
// Every building's only campus stop is Natural Science, as in replay-matched.test.ts.
const NATSCI_ONLY = createCampusStops({
  buildings: [],
  overrides: [],
  walks: [],
  fallback: loadStandInStops().filter((s) => s.stopId === 'NATSCI'),
});

let polls: Poll[];
beforeAll(async () => {
  polls = pollsFrom(await loadSnapshots(SET));
});

describe.skipIf(testDatabaseUrl === undefined)(
  'static feed swap mid-day (Postgres)',
  { timeout: 60_000 },
  () => {
    let pool: pg.Pool;
    const clock = testClock('2026-11-30T08:00:00Z');
    let app: FastifyInstance;
    let planner: Planner;
    let monitor: Monitor;
    let push: ReturnType<typeof fakePush>;
    let live: LiveIndex = NO_LIVE;
    let dev: TestDevice;
    let versionA: number;
    let timetables: Timetables;
    let moved: CarryOverResult;

    beforeEach(async () => {
      pool = await freshTestPool();
      // A is loaded before the term's schedule switch, as LTC's zips are (2–3 weeks early).
      const client = await pool.connect();
      try {
        const r = await loadStaticFeed(client, A_ZIP, () =>
          Temporal.Instant.from('2026-11-12T08:30:00Z'),
        );
        if (r.status !== 'loaded') throw new Error('version A did not load');
        versionA = r.id;
      } finally {
        client.release();
      }
      await dbArchive(pool).put(sha256(A_ZIP), A_ZIP, {
        fetchedAt: '2026-11-12T08:30:00Z',
        lastModified: null,
      });
      clock.set('2026-11-30T08:00:00Z'); // 03:00 Toronto: the nightly planning run
      live = NO_LIVE;
      push = fakePush();
      timetables = createTimetables(pool);
      moved = { carried: 0, left: 0, failed: 0 };
      planner = createPlanner(
        { pool, timetables, campusStops: NATSCI_ONLY, clock: clock.clock },
        silent,
      );
      monitor = newMonitor(newNotifier());
      app = apiApp(pool, clock.clock);
      dev = await createDevice(app);
      const put = (url: string, payload: object) =>
        app.inject({ method: 'PUT', url, headers: dev.headers, payload });
      expect(
        (await put('/v1/places', { places: [{ stop_id: 'DUNDADE2', walk_minutes: 10 }] }))
          .statusCode,
      ).toBe(200);
      expect(
        (await put('/v1/devices/me/push-token', { push_token: TOKEN, platform: 'android' }))
          .statusCode,
      ).toBe(204);
      const res = await app.inject({
        method: 'POST',
        url: '/v1/schedule-items',
        headers: dev.headers,
        payload: CLASS,
      });
      expect(res.statusCode).toBe(201);
      await planner.planAll(transitDate(clock.clock()));
    });
    afterEach(async () => {
      await app.close();
      await pool.end();
    });

    const newNotifier = () =>
      createNotifier({ pool, push: push.client, clock: clock.clock, log: silent });
    const newMonitor = (notifier: MonitorDeps['notifier']) =>
      createMonitor({
        pool,
        timetables,
        campusStops: NATSCI_ONLY,
        notifier,
        clock: clock.clock,
        live: () => live,
        log: silent,
      });

    async function outbound() {
      const res = await app.inject({ method: 'GET', url: '/v1/today', headers: dev.headers });
      const out = TodayResponse.parse(res.json()).commutes.find((c) => c.kind === 'outbound');
      if (out === undefined) throw new Error('no outbound commute');
      const row = await pool.query<{ feed_version_id: number }>(
        'select feed_version_id from commute_plans where id = $1',
        [out.id],
      );
      return {
        id: out.id,
        state: out.state,
        primary: out.primary?.legs.map((l) => l.trip_id),
        backup: out.backup?.option.legs.map((l) => l.trip_id),
        version: row.rows[0]?.feed_version_id,
      };
    }

    /** The server's 03:30 / startup refresh finding B, then what main.ts does with it. */
    async function swapIn(at: string) {
      clock.set(at);
      const serving: Fetcher = () => Promise.resolve(new Response(B_ZIP));
      const client = await pool.connect();
      try {
        const r = await refreshStaticFeed({
          db: client,
          fetcher: serving,
          archive: dbArchive(pool),
          clock: clock.clock,
          userAgent: 'Busward-test',
        });
        expect(r).toMatchObject({
          status: 'loaded',
          feedVersion: B_VERSION,
          activeVersionChanged: true,
        });
        if (r.status === 'loaded' && r.activeVersionChanged) {
          moved = await carryOverCommutes({ pool, timetables, clock: clock.clock, log: silent });
          await planner.planAll(transitDate(clock.clock()));
        }
      } finally {
        client.release();
      }
      const v = await pool.query<{ id: number }>(
        'select id from feed_versions where feed_version = $1',
        [B_VERSION],
      );
      return v.rows[0]?.id;
    }

    /** Tick on each poll (the live feed as the poller holds it); "HH:MM:SSZ title | body". */
    async function tick(on: readonly Poll[], feed: 'snapshot' | 'none' = 'snapshot', errors = 0) {
      const out: string[] = [];
      let failures = 0;
      for (const poll of on) {
        clock.set(poll.now.toString());
        live = feed === 'none' ? NO_LIVE : liveAt(poll, indexLive);
        const before = push.sent.length;
        const s = await monitor.tick();
        failures += s.errors;
        for (const m of push.sent.slice(before)) {
          out.push(`${poll.now.toString().slice(11, 20)} ${m.title} | ${m.body}`);
        }
      }
      expect(failures).toBe(errors);
      return out;
    }
    const logRows = async (planId: string) =>
      (
        await pool.query<{ kind: string; sequence: number; status: string }>(
          `select kind, sequence, status from notification_log where plan_id = $1
            order by created_at`,
          [planId],
        )
      ).rows.map((r) => `${r.kind}#${String(r.sequence)} ${r.status}`);

    it('swapped in at noon: the plan moves to the new trip_ids and the evening alerts are live', async () => {
      const before = await outbound();
      expect(before).toMatchObject({
        state: 'PLANNED',
        primary: ['92314261'],
        backup: ['92314226'],
        version: versionA,
      });

      const versionB = await swapIn('2026-11-30T17:00:00Z'); // 12:00 Toronto
      expect(await outbound()).toEqual({
        id: before.id, // updated in place: the same commute, not a second one
        state: 'PLANNED',
        primary: ['2314261'],
        backup: ['2314226'],
        version: versionB,
      });

      // Live data now matches the plan: exactly replay-matched.test.ts's "on time" alerts.
      expect(await tick(polls)).toEqual([
        '23:47:14Z Leave in 5 min | Route 2 at 7:03 from Dundas at Adelaide WB · on time · arrive NS 7:28',
        '23:52:14Z Leave now | Route 2 in 11 min from Dundas at Adelaide WB · backup 7:26 (16 min late)',
      ]);
      expect(await logRows(before.id)).toEqual(['heads_up#0 sent', 'leave_now#0 sent']);
    });

    // Before the swap the feed is silent (no live data that matches A exists), so the heads-up
    // goes by the timetable: leave_at 18:52, heads-up from 18:42 (23:42Z).
    const silentPolls = (from: string, n: number): Poll[] =>
      Array.from({ length: n }, (_, i) => ({
        now: Temporal.Instant.from(from).add({ seconds: 30 * i }),
        snapshot: null,
      }));
    const HEADS_UP =
      '23:42:14Z Leave in 10 min | Route 2 at 7:03 from Dundas at Adelaide WB · scheduled time, no live data · arrive NS 7:30';
    // With B's ids, exactly the first test's live "leave now".
    const LEAVE_NOW_LIVE =
      '23:52:14Z Leave now | Route 2 in 11 min from Dundas at Adelaide WB · backup 7:26 (16 min late)';
    const onB = async (state: string) => ({
      state,
      primary: ['2314261'],
      backup: ['2314226'],
      version: (
        await pool.query<{ id: number }>('select id from feed_versions where feed_version = $1', [
          B_VERSION,
        ])
      ).rows[0]?.id,
    });
    /** What the monitor reads back (monitor-store.ts); an intent also keeps its message's text. */
    const stored = async (planId: string) =>
      JSON.stringify(
        (
          await pool.query(
            `select plan, monitor - 'pending' as state, monitor #> '{pending,state}' as next_state,
                    monitor #> '{pending,plan}' as next_plan from commute_plans where id = $1`,
            [planId],
          )
        ).rows,
      );
    /** A notifier that runs `hook` around this test's first message. */
    function hooked(
      hook: (send: () => Promise<unknown>) => Promise<void>,
    ): MonitorDeps['notifier'] {
      const real = newNotifier();
      let armed = true;
      return {
        pushesSentToday: (d, date) => real.pushesSentToday(d, date),
        async send(n) {
          if (!armed) return real.send(n);
          armed = false;
          let sent: Awaited<ReturnType<typeof real.send>> | undefined;
          await hook(async () => (sent = await real.send(n)));
          if (sent === undefined) throw new Error('never sent');
          return sent;
        },
      };
    }

    it('a commute already alerted when the swap lands is moved to the new ids: live again, no repeat', async () => {
      expect(await tick(silentPolls('2026-11-30T23:40:44Z', 13), 'none')).toEqual([HEADS_UP]);
      const before = await outbound();
      expect(before).toMatchObject({ state: 'HEADS_UP_SENT', primary: ['92314261'] });

      // A server restart at 18:47 finds B (§4.1: refresh at startup). The swap itself sends
      // nothing; from the next poll the live feed matches the commute.
      await swapIn('2026-11-30T23:47:00Z');
      expect(moved).toEqual({ carried: 1, left: 0, failed: 0 });
      expect(await outbound()).toEqual({ id: before.id, ...(await onB('HEADS_UP_SENT')) });
      expect(await stored(before.id)).not.toMatch(/"92\d{6}"/); // told, confirming, safe: all moved
      expect(await tick(polls)).toEqual([LEAVE_NOW_LIVE]);
      expect(await logRows(before.id)).toEqual(['heads_up#0 sent', 'leave_now#0 sent']);
    });

    it('a leg the new version times differently: the commute stays as it was, on the timetable', async () => {
      expect(await tick(silentPolls('2026-11-30T23:40:44Z', 13), 'none')).toEqual([HEADS_UP]);
      const before = await outbound();
      // The old version had the backup a minute earlier than B has it.
      await pool.query(
        `update commute_plans set plan = jsonb_set(plan, '{backup,option,legs,0,departAt}',
                                                   '"2026-12-01T00:17:00Z"') where id = $1`,
        [before.id],
      );
      const row = await stored(before.id);
      await swapIn('2026-11-30T23:47:00Z');
      expect(moved).toEqual({ carried: 0, left: 1, failed: 0 });
      expect(await outbound()).toEqual(before); // primary too, and still version A
      expect(await stored(before.id)).toBe(row);
      expect(await tick(polls)).toEqual([
        '23:52:14Z Leave now | Route 2 in 11 min from Dundas at Adelaide WB · scheduled time, no live data · backup 7:17 scheduled (5 min late)',
      ]);
    });

    it.each([
      ['after sending', 'the alert is not repeated', [HEADS_UP], [LEAVE_NOW_LIVE]],
      [
        'before sending',
        'the alert still goes, now live',
        [],
        [
          '23:47:14Z Leave in 5 min | Route 2 at 7:03 from Dundas at Adelaide WB · on time · arrive NS 7:28',
          LEAVE_NOW_LIVE,
        ],
      ],
    ])('a crash %s the heads-up, then the swap: %s', async (when, _, first, then) => {
      monitor = newMonitor(
        hooked(async (send) => {
          if (when === 'after sending') await send();
          throw new Error('crash');
        }),
      );
      expect(await tick(silentPolls('2026-11-30T23:42:14Z', 1), 'none', 1)).toEqual(first);
      const { id } = await outbound();
      expect(await stored(id)).toContain('"next_plan":{'); // the intent, not yet cleared

      await swapIn('2026-11-30T23:47:00Z');
      expect(moved).toMatchObject({ carried: 1, left: 0, failed: 0 });
      expect(await stored(id)).not.toMatch(/"92\d{6}"/); // the pending intent's plan included
      monitor = newMonitor(newNotifier());
      expect(await tick(polls)).toEqual(then);
      expect(await logRows(id)).toEqual(['heads_up#0 sent', 'leave_now#0 sent']);
      expect(await outbound()).toMatchObject(await onB('LEAVE_SENT'));
    });

    it('the swap landing while an alert is being sent: the new ids survive the monitor’s save', async () => {
      monitor = newMonitor(
        hooked(async (send) => {
          await swapIn(clock.clock().add({ seconds: 1 }).toString());
          await send();
        }),
      );
      expect(await tick(silentPolls('2026-11-30T23:42:14Z', 1), 'none')).toEqual([HEADS_UP]);
      expect(moved).toEqual({ carried: 1, left: 0, failed: 0 });
      const { id } = await outbound();
      expect(await stored(id)).not.toMatch(/"92\d{6}"/);
      expect(await tick(silentPolls('2026-11-30T23:42:44Z', 1), 'none')).toEqual([]);
      expect(await outbound()).toEqual({ id, ...(await onB('HEADS_UP_SENT')) });
      expect(await tick(polls)).toEqual([LEAVE_NOW_LIVE]);
      expect(await logRows(id)).toEqual(['heads_up#0 sent', 'leave_now#0 sent']);
    });

    it('the monitor saving between the read and the write: read again, nothing overwritten', async () => {
      await tick(silentPolls('2026-11-30T23:30:14Z', 1), 'none');
      const { id } = await outbound();
      const client = await pool.connect();
      try {
        await loadStaticFeed(client, B_ZIP, clock.clock);
      } finally {
        client.release();
      }
      await dbArchive(pool).put(sha256(B_ZIP), B_ZIP, {
        fetchedAt: clock.clock().toString(),
        lastModified: null,
      });
      // The heads-up goes out just as the swap is about to write the row it read before it.
      let raced = false;
      const racing = Object.create(pool) as pg.Pool;
      racing.query = (async (sql: string, params: unknown[]) => {
        if (!raced && sql.trimStart().startsWith('update commute_plans')) {
          raced = true;
          expect(await tick(silentPolls('2026-11-30T23:42:14Z', 1), 'none')).toEqual([HEADS_UP]);
        }
        return pool.query(sql, params);
      }) as typeof pool.query;
      moved = await carryOverCommutes({
        pool: racing,
        timetables,
        clock: clock.clock,
        log: silent,
      });
      expect(raced).toBe(true);
      expect(moved).toEqual({ carried: 1, left: 0, failed: 0 });
      expect(await outbound()).toEqual({ id, ...(await onB('HEADS_UP_SENT')) });
      // The heads-up's state is kept with the new ids, so the next alert is "leave now".
      expect(await stored(id)).toMatch(/"phase":"HEADS_UP_SENT"/);
      expect(await stored(id)).not.toMatch(/"92\d{6}"/);
      expect(await tick(polls)).toEqual([LEAVE_NOW_LIVE]);
      expect(await logRows(id)).toEqual(['heads_up#0 sent', 'leave_now#0 sent']);
    });

    it('a stored commute that cannot be read fails alone: the rest of the day is still planned', async () => {
      await tick(silentPolls('2026-11-30T23:30:14Z', 1), 'none');
      const { id } = await outbound();
      await pool.query(
        `update commute_plans set plan = jsonb_set(plan, '{primary,legs}', '[]') where id = $1`,
        [id],
      );
      const versionB = await swapIn('2026-11-30T23:47:00Z');
      expect(moved).toEqual({ carried: 0, left: 0, failed: 1 });
      const home = await pool.query(
        "select feed_version_id from commute_plans where kind = 'return'",
      );
      expect(home.rows).toEqual([{ feed_version_id: versionB }]);
    });

    it('a trip home whose digest went out: the last bus is moved, for its warning', async () => {
      // Class ends 20:30; the digest goes 10 min before. The last-bus warning reads the plan
      // hours later (last-bus-loop.ts).
      await tick(silentPolls('2026-12-01T01:20:14Z', 1), 'none');
      const home = async () =>
        (
          await pool.query<{ id: string; state: string; plan: unknown; feed_version_id: number }>(
            "select id, state, plan, feed_version_id from commute_plans where kind = 'return'",
          )
        ).rows[0];
      const before = await home();
      expect(before?.state).toBe('DONE');
      const versionB = await swapIn('2026-12-01T01:30:00Z');
      const after = await home();
      expect(after).toMatchObject({ id: before?.id, state: 'DONE', feed_version_id: versionB });
      expect(JSON.stringify(after?.plan)).toBe(
        JSON.stringify(before?.plan).replaceAll('"tripId":"9', '"tripId":"'),
      );
    });
  },
);
