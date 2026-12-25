// POST /v1/schedule-items/:id/next-trip (founder decision 2026-12-08, "next class from here").
//
// Fixture ltc/2026-11-30 (routes 02 and 13; live trip ids match its zip), Monday 2026-11-30,
// first live snapshot (header 18:47:14 Toronto, UTC−5). Expected buses as in
// packages/gtfs/src/next-trip.test.ts, read from stop_times.txt and the decoded snapshot:
//   2314261 DUNDCLK4 18:49:01 (live 18:51:48), DUNDADE2 19:03:00 (live 19:03:00),
//           ALUMHAL1 19:23:04, NATSCI 19:27:00 (live 19:25:21)
//   2314226 DUNDADE2 19:18:00 (live 19:27:02), NATSCI 19:42:00 (live 19:53:23)
// Campus stops are given per building so the test controls them: NS → NATSCI (walk 3),
// AH → ALUMHAL1 (walk 2).

import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { decodeTripUpdates, type TripUpdatesFeed } from '@busward/gtfs/rt';
import { ErrorResponse, NextTripResponse, type ScheduleItemInput } from '@busward/shared';
import { buildApp } from '../app.ts';
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import type { CampusStops } from '../engine/campus-stops.ts';
import { createTimetables } from '../engine/timetables.ts';
import { sha256 } from '../feeds/capture.ts';
import { loadStaticFeed } from '../feeds/static-loader.ts';
import { dbArchive } from '../feeds/static-refresh.ts';
import { loggerOptions } from '../log.ts';
import { createDevice, type TestDevice } from './testing.ts';

const SET = '../../../../data/fixtures/ltc/2026-11-30';
const ZIP = new Uint8Array(readFileSync(new URL(`${SET}/static.zip`, import.meta.url)));
const FEED = decodeTripUpdates(
  new Uint8Array(
    readFileSync(new URL(`${SET}/rt/2026-11-30T23-47-38Z/tripUpdates.pb`, import.meta.url)),
  ),
);
const at = (hms: string) =>
  Temporal.ZonedDateTime.from(`2026-11-30T${hms}[America/Toronto]`).toInstant().toString();
const clockOf = (iso: string | undefined) =>
  iso === undefined
    ? undefined
    : Temporal.Instant.from(iso).toZonedDateTimeISO('America/Toronto').toPlainTime().toString();
const hm = (h: number, m: number) => (h * 60 + m) * 60;

const STOPS: Record<string, { stopId: string; walkMin: number }[]> = {
  NS: [{ stopId: 'NATSCI', walkMin: 3 }],
  AH: [{ stopId: 'ALUMHAL1', walkMin: 2 }],
};
const campusStops: CampusStops = {
  forIndex: () => (code) => STOPS[code] ?? [],
  positionOf: () => undefined,
  isVerified: () => false,
};

const monday = (over: Partial<ScheduleItemInput>): ScheduleItemInput => ({
  label: 'Class',
  building_code: 'NS',
  room: '1',
  weekdays: [1],
  start_secs: hm(17, 30),
  end_secs: hm(18, 20),
  first_date: '2026-11-30',
  last_date: '2026-12-07',
  ...over,
});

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
  'POST /v1/schedule-items/:id/next-trip (Postgres)',
  { timeout: 120_000 },
  () => {
    let pool: pg.Pool;
    let app: FastifyInstance;
    let now = Temporal.Instant.from(at('18:47:38'));
    let feed: TripUpdatesFeed | null = FEED;
    const replans: string[] = [];
    const logs = capture();
    let dev: TestDevice;
    const ids = { first: '', later: '', ah: '', tuesday: '', evening: '' };

    async function call(method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown, d = dev) {
      return app.inject({
        method,
        url,
        headers: d.headers,
        ...(payload === undefined ? {} : { payload: payload as object }),
      });
    }
    const nextTrip = (id: string, payload: unknown, d = dev) =>
      call('POST', `/v1/schedule-items/${id}/next-trip`, payload, d);
    async function addItem(item: ScheduleItemInput, d = dev): Promise<string> {
      const res = await call('POST', '/v1/schedule-items', item, d);
      expect(res.statusCode).toBe(201);
      return res.json<{ id: string }>().id;
    }
    const errorCode = (body: string) => ErrorResponse.parse(JSON.parse(body)).error.code;

    beforeAll(async () => {
      pool = await freshTestPool();
      const client = await pool.connect();
      try {
        await loadStaticFeed(client, ZIP, () => Temporal.Instant.from('2026-11-30T12:00:00Z'));
      } finally {
        client.release();
      }
      await dbArchive(pool).put(sha256(ZIP), ZIP, {
        fetchedAt: '2026-11-30T12:00:00Z',
        lastModified: null,
      });
      app = buildApp({
        pool,
        clock: () => now,
        timetables: createTimetables(pool),
        campusStops,
        currentAlerts: () => null,
        currentTripUpdates: () => feed,
        currentVehiclePositions: () => null,
        checkDatabase: () => Promise.resolve(true),
        staticFeedVersion: () => Promise.resolve(null),
        realtimeFeedAgeSeconds: () => null,
        feedHealth: () => Promise.reject(new Error('feed health is not used here')),
        onUserDataChanged: (d) => replans.push(d),
        logger: { ...loggerOptions('debug'), stream: logs.stream },
      });
    });
    afterAll(async () => {
      await app.close();
      await pool.end();
    });

    /**
     * A device with home stop DUNDADE2 (walk 5) and Monday classes: NS 17:30 (first of the
     * block), NS 19:50 (`later`), AH 20:00, NS 21:00 (`evening`), and a Tuesday-only class.
     * A new device each time keeps the per-device rate limit out of the way (the clock is fixed).
     */
    async function setup(): Promise<void> {
      dev = await createDevice(app);
      expect(
        (await call('PUT', '/v1/places', { places: [{ stop_id: 'DUNDADE2', walk_minutes: 5 }] }))
          .statusCode,
      ).toBe(200);
      ids.first = await addItem(monday({}));
      ids.later = await addItem(monday({ start_secs: hm(19, 50), end_secs: hm(20, 40) }));
      ids.ah = await addItem(
        monday({ building_code: 'AH', start_secs: hm(20, 0), end_secs: hm(20, 50) }),
      );
      ids.tuesday = await addItem(
        monday({ weekdays: [2], start_secs: hm(19, 50), end_secs: hm(20, 40) }),
      );
      ids.evening = await addItem(monday({ start_secs: hm(21, 0), end_secs: hm(21, 50) }));
    }

    beforeEach(async () => {
      now = Temporal.Instant.from(at('18:47:38'));
      feed = FEED;
      await setup();
      replans.length = 0;
    });

    it('plans from the home stops, live, with a backup', async () => {
      const res = await nextTrip(ids.later, { from: 'home' });
      expect(res.statusCode).toBe(200);
      const body = NextTripResponse.parse(res.json());
      expect(body.status).toBe('planned');
      expect(clockOf(body.class_start_at)).toBe('19:50:00');
      expect(clockOf(body.target_at)).toBe('19:40:00');
      expect(body.realtime_as_of).not.toBeNull();
      const p = body.primary;
      expect(p?.option.legs[0]?.trip_id).toBe('2314261');
      expect(p?.option.legs[0]?.from_stop_id).toBe('DUNDADE2');
      expect(p?.option.legs.at(-1)?.to_stop_id).toBe('NATSCI');
      expect(p?.forecast.time_source).toBe('live');
      expect(clockOf(p?.forecast.leave_at)).toBe('18:57:00');
      expect(clockOf(p?.forecast.door_arrival_at)).toBe('19:28:21');
      expect(p?.minutes_late).toBe(0);
      expect(body.backup?.option.legs[0]?.trip_id).toBe('2314226');
      expect(body.backup?.minutes_late).toBe(7);
      expect(body.walk_instead_minutes).toBeNull();
    });

    it('plans from the stops the phone sent, with their walks', async () => {
      const res = await nextTrip(ids.later, {
        from: 'nearby',
        stops: [{ stop_id: 'DUNDCLK4', walk_minutes: 2 }],
      });
      const body = NextTripResponse.parse(res.json());
      expect(body.primary?.option.legs[0]?.from_stop_id).toBe('DUNDCLK4');
      expect(clockOf(body.primary?.forecast.leave_at)).toBe('18:48:48');
    });

    it("plans to the asked class's building", async () => {
      const res = await nextTrip(ids.ah, { from: 'home' });
      const body = NextTripResponse.parse(res.json());
      expect(body.primary?.option.legs.at(-1)?.to_stop_id).toBe('ALUMHAL1');
      expect(clockOf(body.class_start_at)).toBe('20:00:00');
    });

    it('labels timetabled times and says why when there is no live feed (§5.5)', async () => {
      feed = null;
      const body = NextTripResponse.parse((await nextTrip(ids.later, { from: 'home' })).json());
      expect(body.realtime_as_of).toBeNull();
      expect(body.primary?.forecast).toMatchObject({
        time_source: 'scheduled',
        scheduled_reason: 'feed_unavailable',
      });
    });

    it('answers inside the window only: from the block’s first class until this class', async () => {
      // One block (default 180 min home gap): 17:30, 19:50, 20:00 and 21:00.
      const cases: [string, number][] = [
        ['17:29:59', 409],
        ['17:30:00', 200],
        ['19:49:59', 200],
        ['19:50:00', 409],
      ];
      for (const [time, status] of cases) {
        now = Temporal.Instant.from(at(time));
        feed = null;
        const res = await nextTrip(ids.later, { from: 'home' });
        expect([time, res.statusCode]).toEqual([time, status]);
        if (status === 409) expect(errorCode(res.body)).toBe('outside_window');
      }
      // Hours before the 21:00 class, once the block has begun: a student who stayed home.
      now = Temporal.Instant.from(at('17:45:00'));
      expect((await nextTrip(ids.evening, { from: 'home' })).statusCode).toBe(200);
      // The block's first class has its own commute: never answered here.
      now = Temporal.Instant.from(at('17:00:00'));
      expect(errorCode((await nextTrip(ids.first, { from: 'home' })).body)).toBe('outside_window');
    });

    it('refuses a class that is not on today', async () => {
      const res = await nextTrip(ids.tuesday, { from: 'home' });
      expect(res.statusCode).toBe(409);
      expect(errorCode(res.body)).toBe('not_today');
    });

    it('refuses a class skipped today', async () => {
      const d = await createDevice(app);
      await call('PUT', '/v1/places', { places: [{ stop_id: 'DUNDADE2' }] }, d);
      const id = await addItem(monday({ start_secs: hm(19, 50), end_secs: hm(20, 40) }), d);
      expect(
        (await call('POST', '/v1/skips', { date: '2026-11-30', item_id: id }, d)).statusCode,
      ).toBe(201);
      const res = await nextTrip(id, { from: 'home' }, d);
      expect(errorCode(res.body)).toBe('not_today');
    });

    it('needs a home stop to plan from home', async () => {
      const d = await createDevice(app);
      await addItem(monday({}), d); // the block's first class: the 19:50 one is a later class
      const id = await addItem(monday({ start_secs: hm(19, 50), end_secs: hm(20, 40) }), d);
      const res = await nextTrip(id, { from: 'home' }, d);
      expect(res.statusCode).toBe(409);
      expect(errorCode(res.body)).toBe('no_home_stop');
      // From stops it works without one.
      const near = await nextTrip(
        id,
        { from: 'nearby', stops: [{ stop_id: 'DUNDADE2', walk_minutes: 5 }] },
        d,
      );
      expect(near.statusCode).toBe(200);
    });

    it('rejects bad input, including any coordinates', async () => {
      const stop = { stop_id: 'DUNDADE2', walk_minutes: 5 };
      const bad: unknown[] = [
        {},
        { from: 'gps', lat: 43, lon: -81.2 },
        { from: 'home', lat: 43, lon: -81.2 },
        { from: 'nearby', stops: [] },
        { from: 'nearby', stops: Array.from({ length: 11 }, () => stop) },
        { from: 'nearby', stops: [{ ...stop, walk_minutes: 21 }] },
        { from: 'nearby', stops: [{ ...stop, walk_minutes: -1 }] },
        { from: 'nearby', stops: [{ ...stop, walk_minutes: 2.5 }] },
        { from: 'nearby', stops: [{ ...stop, lat: 43, lon: -81.2 }] },
        { from: 'nearby', stops: [stop], lat: 43, lon: -81.2 },
        { from: 'nearby', stops: [{ stop_id: '', walk_minutes: 1 }] },
      ];
      for (const [i, payload] of bad.entries()) {
        if (i > 0 && i % 5 === 0) await setup(); // stay under the per-device limit
        const res = await nextTrip(ids.later, payload);
        expect([JSON.stringify(payload), res.statusCode]).toEqual([JSON.stringify(payload), 400]);
        expect(errorCode(res.body)).toBe('invalid_request');
      }
      await setup();
      const ten = await nextTrip(ids.later, {
        from: 'nearby',
        stops: Array.from({ length: 10 }, () => stop),
      });
      expect(ten.statusCode).toBe(200);
      expect((await nextTrip('not-a-uuid', { from: 'home' })).statusCode).toBe(400);
    });

    it('needs a device secret, and hides classes that are not this device’s', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/v1/schedule-items/${ids.later}/next-trip`,
        payload: { from: 'home' },
      });
      expect(res.statusCode).toBe(401);
      const other = await createDevice(app);
      expect((await nextTrip(ids.later, { from: 'home' }, other)).statusCode).toBe(404);
      expect((await nextTrip(crypto.randomUUID(), { from: 'home' })).statusCode).toBe(404);
    });

    it('stores nothing, logs no stop, and does not re-plan', async () => {
      const counts = async () => {
        const tables = await pool.query<{ t: string }>(
          `select table_name as t from information_schema.tables
            where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`,
        );
        const out: Record<string, number> = {};
        for (const { t } of tables.rows) {
          const r = await pool.query<{ n: string }>(`select count(*) as n from "${t}"`);
          out[t] = Number(r.rows[0]?.n);
        }
        return out;
      };
      const before = await counts();
      const logStart = logs.text().length;
      const res = await nextTrip(ids.later, {
        from: 'nearby',
        stops: [
          { stop_id: 'DUNDCLK4', walk_minutes: 2 },
          { stop_id: 'ARGYMAL2', walk_minutes: 7 },
        ],
      });
      expect(res.statusCode).toBe(200);
      expect(await counts()).toEqual(before);
      const logged = logs.text().slice(logStart);
      expect(logged).not.toContain('DUNDCLK4');
      expect(logged).not.toContain('ARGYMAL2');
      expect(logged).not.toContain('walk_minutes');
      expect(replans).toEqual([]);
    });

    it('is rate limited per device', async () => {
      const d = await createDevice(app);
      await addItem(monday({}), d); // the block's first class: the 19:50 one is a later class
      const id = await addItem(monday({ start_secs: hm(19, 50), end_secs: hm(20, 40) }), d);
      const statuses: number[] = [];
      for (let i = 0; i < 7; i++) {
        statuses.push(
          (
            await nextTrip(
              id,
              { from: 'nearby', stops: [{ stop_id: 'DUNDADE2', walk_minutes: 5 }] },
              d,
            )
          ).statusCode,
        );
      }
      expect(statuses).toEqual([200, 200, 200, 200, 200, 200, 429]);
    });
  },
);
