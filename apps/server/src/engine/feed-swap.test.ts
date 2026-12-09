// Static feed swap mid-day (CLAUDE.md §4.1 last bullet, §5.6): when a newly loaded zip becomes
// the version in force, today's commutes are re-planned with its trip_ids, and the monitor
// keeps working with no lost or repeated alert. Wiring under test, as in main.ts: the static
// refresh reports `activeVersionChanged`, then `planner.planAll(today)`; the planner and the
// monitor read the version in force through `createTimetables` (versionFor by service date).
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
import { loadStandInStops } from '@bustle/campus/stand-in';
import { indexLive, NO_LIVE, type LiveIndex } from '@bustle/gtfs/live';
import { TodayResponse, transitDate } from '@bustle/shared';
import { apiApp, createDevice, SAMPLE_ITEM, testClock, type TestDevice } from '../api/testing.ts';
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import { sha256, type Fetcher } from '../feeds/capture.ts';
import { loadStaticFeed } from '../feeds/static-loader.ts';
import { dbArchive, refreshStaticFeed } from '../feeds/static-refresh.ts';
import { createNotifier } from '../notify/notifier.ts';
import { fakePush, silent } from '../notify/testing.ts';
import { createCampusStops } from './campus-stops.ts';
import { createMonitor, type Monitor } from './monitor-loop.ts';
import { createPlanner, type Planner } from './planner.ts';
import { liveAt, loadSnapshots, pollsFrom, type Poll } from './replay.ts';
import { createTimetables } from './timetables.ts';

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
      const timetables = createTimetables(pool);
      planner = createPlanner(
        { pool, timetables, campusStops: NATSCI_ONLY, clock: clock.clock },
        silent,
      );
      monitor = createMonitor({
        pool,
        timetables,
        campusStops: NATSCI_ONLY,
        notifier: createNotifier({ pool, push: push.client, clock: clock.clock, log: silent }),
        clock: clock.clock,
        live: () => live,
        log: silent,
      });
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
          userAgent: 'Bustle-test',
        });
        expect(r).toMatchObject({
          status: 'loaded',
          feedVersion: B_VERSION,
          activeVersionChanged: true,
        });
        if (r.status === 'loaded' && r.activeVersionChanged) {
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
    async function tick(on: readonly Poll[], feed: 'snapshot' | 'none' = 'snapshot') {
      const out: string[] = [];
      for (const poll of on) {
        clock.set(poll.now.toString());
        live = feed === 'none' ? NO_LIVE : liveAt(poll, indexLive);
        const before = push.sent.length;
        const s = await monitor.tick();
        expect(s.errors).toBe(0);
        for (const m of push.sent.slice(before)) {
          out.push(`${poll.now.toString().slice(11, 20)} ${m.title} | ${m.body}`);
        }
      }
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

    it('a commute already alerted when the swap lands keeps its bus: no repeat, nothing lost', async () => {
      // Before the swap the feed is silent (no live data that matches A exists), so the
      // heads-up goes by the timetable: leave_at 18:52, heads-up from 18:42 (23:42Z).
      const silentPolls = Array.from({ length: 13 }, (_, i) => ({
        now: Temporal.Instant.from('2026-11-30T23:40:44Z').add({ seconds: 30 * i }),
        snapshot: null,
      }));
      const first = await tick(silentPolls, 'none');
      expect(first).toEqual([
        '23:42:14Z Leave in 10 min | Route 2 at 7:03 from Dundas at Adelaide WB · scheduled time, no live data · arrive NS 7:30',
      ]);
      const before = await outbound();
      expect(before).toMatchObject({ state: 'HEADS_UP_SENT', primary: ['92314261'] });

      // A server restart at 18:47 finds B (§4.1: refresh at startup). Re-planning never
      // overwrites a commute being monitored (plan-device.ts), so this one keeps A's trip_ids,
      // which the live feed (B's) does not carry: it goes on by the timetable, still labelled
      // as such, and "leave now" is sent once, at the timetabled leave_at.
      await swapIn('2026-11-30T23:47:00Z');
      expect(await outbound()).toMatchObject({
        id: before.id,
        state: 'HEADS_UP_SENT',
        primary: ['92314261'],
        version: versionA,
      });
      const after = await tick(polls);
      // (Live, the backup was 8 min late: 7:26, as in the first test. Unseen under A's ids.)
      expect(after).toEqual([
        '23:52:14Z Leave now | Route 2 in 11 min from Dundas at Adelaide WB · scheduled time, no live data · backup 7:18 scheduled (5 min late)',
      ]);
      expect(await logRows(before.id)).toEqual(['heads_up#0 sent', 'leave_now#0 sent']);
    });
  },
);
