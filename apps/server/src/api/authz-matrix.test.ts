// Authorisation matrix (CLAUDE.md §10.3): device A cannot read, change or delete device B's
// rows on any route. Every registered route needs a row here; adding a route without one
// fails the first test.

import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CampusResponse,
  DeviceExport,
  Places,
  ScheduleItem,
  ScheduleItemsResponse,
  SettingsResponse,
  SkipsResponse,
  StopsResponse,
  TodayResponse,
} from '@busward/shared';
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import {
  apiApp,
  createDevice,
  insertPlan,
  loadFixtureFeed,
  SAMPLE_ITEM,
  STOP_A,
  STOP_B,
  testClock,
  type TestDevice,
} from './testing.ts';

interface Ctx {
  app: FastifyInstance;
  pool: pg.Pool;
  /** The attacker: a device with no data of its own. */
  a: TestDevice;
  /** The victim, with data in every table. */
  b: TestDevice;
  bItemId: string;
  bPlanId: string;
  /** Everything B owns, read straight from the database. */
  snapshotB: () => Promise<unknown>;
}

/** The date of the victim's class skip. */
const B_SKIP_DATE = '2026-12-02';

type Row =
  { public: string } | { attempt: (ctx: Ctx) => Promise<void>; url?: (ctx: Ctx) => string };

const MATRIX: Record<string, Row> = {
  'GET /v1/health': { public: 'liveness, no data' },
  'GET /v1/status': { public: 'feed freshness, no user data' },
  'GET /v1/health/feeds': { public: 'feed health for the uptime monitor, no user data' },
  'POST /v1/devices': { public: 'creates a new device; takes no device id' },
  'GET /v1/map/london.pmtiles': { public: 'OpenStreetMap tiles, no user data' },
  'GET /v1/map/fonts/:stack/:range': { public: 'open map fonts, no user data' },

  'PUT /v1/devices/me/push-token': {
    attempt: async ({ app, a }) => {
      const res = await app.inject({
        method: 'PUT',
        url: '/v1/devices/me/push-token',
        headers: a.headers,
        payload: { push_token: 'ExponentPushToken[attacker]', platform: 'android' },
      });
      expect(res.statusCode).toBe(204);
    },
  },
  'DELETE /v1/devices/me': {
    attempt: async ({ app }) => {
      const throwaway = await createDevice(app);
      const res = await app.inject({
        method: 'DELETE',
        url: '/v1/devices/me',
        headers: throwaway.headers,
      });
      expect(res.statusCode).toBe(204);
    },
  },
  'GET /v1/devices/me/export': {
    // A's export holds A's rows only: nothing of B's, by id, value or table.
    attempt: async ({ app, a, b, bItemId, bPlanId }) => {
      const res = await app.inject({ url: '/v1/devices/me/export', headers: a.headers });
      const body = DeviceExport.parse(res.json());
      expect(body.device.id).toBe(a.id);
      expect(body.places).toEqual([]);
      expect(body.schedule_items).toEqual([]);
      expect(body.commute_plans).toEqual([]);
      expect(body.notification_log).toEqual([]);
      expect(body.feedback).toEqual([]);
      expect(body.trip_positions).toEqual([]);
      expect(body.skips.some((s) => s.item_id === bItemId)).toBe(false);
      for (const s of [b.id, bItemId, bPlanId, 'ExponentPushToken[victim]']) {
        expect(res.body).not.toContain(s);
      }
    },
  },
  'GET /v1/settings': {
    attempt: async ({ app, a }) => {
      const res = await app.inject({ url: '/v1/settings', headers: a.headers });
      expect(SettingsResponse.parse(res.json()).arrive_buffer_min).toBe(10); // A's default
    },
  },
  'PUT /v1/settings': {
    attempt: async ({ app, a }) => {
      const res = await app.inject({
        method: 'PUT',
        url: '/v1/settings',
        headers: a.headers,
        payload: {
          arrive_buffer_min: 0,
          heads_up_min: 1,
          home_gap_min: 30,
          quiet_hours: null,
          show_class_names: false,
        },
      });
      expect(res.statusCode).toBe(200);
    },
  },
  'POST /v1/pause': {
    attempt: async ({ app, a }) => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/pause',
        headers: a.headers,
        payload: { until: '2026-12-25' },
      });
      expect(res.statusCode).toBe(200);
    },
  },
  'GET /v1/places': {
    attempt: async ({ app, a }) => {
      const res = await app.inject({ url: '/v1/places', headers: a.headers });
      expect(Places.parse(res.json()).places).toEqual([]);
    },
  },
  'PUT /v1/places': {
    attempt: async ({ app, a }) => {
      const res = await app.inject({
        method: 'PUT',
        url: '/v1/places',
        headers: a.headers,
        payload: { places: [{ stop_id: STOP_A }] },
      });
      expect(res.statusCode).toBe(200);
    },
  },
  'GET /v1/schedule-items': {
    attempt: async ({ app, a }) => {
      const res = await app.inject({ url: '/v1/schedule-items', headers: a.headers });
      expect(ScheduleItemsResponse.parse(res.json()).items).toEqual([]);
    },
  },
  'POST /v1/schedule-items': {
    attempt: async ({ app, a, pool }) => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/schedule-items',
        headers: a.headers,
        payload: SAMPLE_ITEM,
      });
      const item = ScheduleItem.parse(res.json());
      const owner = await pool.query('select device_id from schedule_items where id = $1', [
        item.id,
      ]);
      expect(owner.rows).toEqual([{ device_id: a.id }]);
    },
  },
  'PUT /v1/schedule-items/:id': {
    url: ({ bItemId }) => `/v1/schedule-items/${bItemId}`,
    attempt: async ({ app, a, bItemId }) => {
      const res = await app.inject({
        method: 'PUT',
        url: `/v1/schedule-items/${bItemId}`,
        headers: a.headers,
        payload: { ...SAMPLE_ITEM, label: 'Hijacked' },
      });
      expect(res.statusCode).toBe(404);
    },
  },
  'DELETE /v1/schedule-items/:id': {
    url: ({ bItemId }) => `/v1/schedule-items/${bItemId}`,
    attempt: async ({ app, a, bItemId }) => {
      const res = await app.inject({
        method: 'DELETE',
        url: `/v1/schedule-items/${bItemId}`,
        headers: a.headers,
      });
      expect(res.statusCode).toBe(404);
    },
  },
  'POST /v1/schedule-items/:id/next-trip': {
    // A cannot learn B's class (building, time) or plan to it: B's class looks like one that
    // does not exist, whether A asks from home or from stops.
    url: ({ bItemId }) => `/v1/schedule-items/${bItemId}/next-trip`,
    attempt: async ({ app, a, bItemId }) => {
      for (const payload of [
        { from: 'home' },
        { from: 'nearby', stops: [{ stop_id: STOP_A, walk_minutes: 3 }] },
      ]) {
        const res = await app.inject({
          method: 'POST',
          url: `/v1/schedule-items/${bItemId}/next-trip`,
          headers: a.headers,
          payload,
        });
        expect(res.statusCode).toBe(404);
      }
    },
  },
  'POST /v1/plans/:id/skip': {
    url: ({ bPlanId }) => `/v1/plans/${bPlanId}/skip`,
    attempt: async ({ app, a, bPlanId }) => {
      const res = await app.inject({
        method: 'POST',
        url: `/v1/plans/${bPlanId}/skip`,
        headers: a.headers,
      });
      expect(res.statusCode).toBe(404);
    },
  },
  'POST /v1/skips': {
    // B's class looks like one that does not exist; A's own skip is stored under A.
    attempt: async ({ app, a, bItemId, pool }) => {
      const send = (payload: object) =>
        app.inject({ method: 'POST', url: '/v1/skips', headers: a.headers, payload });
      expect((await send({ date: B_SKIP_DATE, item_id: bItemId })).statusCode).toBe(404);
      expect((await send({ date: B_SKIP_DATE })).statusCode).toBe(201);
      const rows = await pool.query('select device_id, item_id from skips where device_id = $1', [
        a.id,
      ]);
      expect(rows.rows).toEqual([{ device_id: a.id, item_id: null }]);
    },
  },
  'GET /v1/skips': {
    attempt: async ({ app, a, bItemId }) => {
      const res = await app.inject({ url: '/v1/skips', headers: a.headers });
      const skips = SkipsResponse.parse(res.json()).skips;
      expect(skips.some((s) => s.item_id === bItemId)).toBe(false);
    },
  },
  'DELETE /v1/skips': {
    attempt: async ({ app, a, bItemId }) => {
      const res = await app.inject({
        method: 'DELETE',
        url: '/v1/skips',
        headers: a.headers,
        payload: { date: B_SKIP_DATE, item_id: bItemId },
      });
      expect(res.statusCode).toBe(404);
    },
  },
  'POST /v1/feedback': {
    // A cannot answer for B's plan: it looks like a plan that does not exist.
    attempt: async ({ app, a, bPlanId, pool }) => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/feedback',
        headers: a.headers,
        payload: { plan_id: bPlanId, verdict: 'bus_full' },
      });
      expect(res.statusCode).toBe(404);
      const rows = await pool.query('select device_id from feedback where device_id = $1', [a.id]);
      expect(rows.rows).toHaveLength(0);
    },
  },
  'POST /v1/plans/:id/missed': {
    // A cannot re-plan B's commute: it looks like a plan that does not exist.
    url: ({ bPlanId }) => `/v1/plans/${bPlanId}/missed`,
    attempt: async ({ app, a, bPlanId }) => {
      const res = await app.inject({
        method: 'POST',
        url: `/v1/plans/${bPlanId}/missed`,
        headers: a.headers,
      });
      expect(res.statusCode).toBe(404);
    },
  },
  'POST /v1/plans/:id/position': {
    // A cannot place B's student anywhere: B's plan looks like one that does not exist, and
    // nothing is stored for either device.
    url: ({ bPlanId }) => `/v1/plans/${bPlanId}/position`,
    attempt: async ({ app, pool, a, bPlanId }) => {
      const res = await app.inject({
        method: 'POST',
        url: `/v1/plans/${bPlanId}/position`,
        headers: a.headers,
        payload: { lat: 43, lon: -81.3, accuracy_m: 5, recorded_at: '2026-11-25T14:00:00Z' },
      });
      expect(res.statusCode).toBe(404);
      const rows = await pool.query('select 1 from trip_positions where device_id = $1', [a.id]);
      expect(rows.rows).toHaveLength(0);
    },
  },
  'GET /v1/plans/:id/vehicle': {
    // A cannot see which bus B's student is taking: B's plan looks like one that does not exist.
    url: ({ bPlanId }) => `/v1/plans/${bPlanId}/vehicle`,
    attempt: async ({ app, a, bPlanId }) => {
      const res = await app.inject({ url: `/v1/plans/${bPlanId}/vehicle`, headers: a.headers });
      expect(res.statusCode).toBe(404);
      expect(res.payload).not.toContain(bPlanId);
    },
  },
  'POST /v1/trips/vehicle': {
    // Public LTC data for a leg A names itself: it reads no device's rows, so it cannot reveal
    // or change B's. It still requires a device, and writes nothing for A either.
    attempt: async ({ app, pool, a }) => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/trips/vehicle',
        headers: a.headers,
        payload: {
          trip_id: 'NOSUCHTRIP',
          service_date: '2026-11-25',
          from_stop_id: STOP_A,
          to_stop_id: STOP_B,
        },
      });
      // This suite archives no static zip, so there is no timetable to look the trip up in.
      expect(res.statusCode).toBe(503);
      const rows = await pool.query('select 1 from commute_plans where device_id = $1', [a.id]);
      expect(rows.rows).toHaveLength(0);
    },
  },
  'GET /v1/stops': {
    // Shared transit data, not device data; it still requires a device.
    attempt: async ({ app, a }) => {
      const res = await app.inject({ url: '/v1/stops', headers: a.headers });
      expect(StopsResponse.parse(res.json()).stops.length).toBeGreaterThan(0);
    },
  },
  'GET /v1/campus/:id': {
    // Shared campus data, not device data; it still requires a device.
    url: () => '/v1/campus/western',
    attempt: async ({ app, a }) => {
      const res = await app.inject({ url: '/v1/campus/western', headers: a.headers });
      expect(CampusResponse.parse(res.json()).buildings.length).toBeGreaterThan(0);
    },
  },
  'GET /v1/today': {
    attempt: async ({ app, a, bPlanId }) => {
      const res = await app.inject({ url: '/v1/today', headers: a.headers });
      expect(res.statusCode).toBe(200);
      const body = TodayResponse.parse(res.json());
      expect(body.commutes).toEqual([]);
      expect(res.body).not.toContain(bPlanId);
    },
  },
  'GET /v1/departures': {
    // Shared transit data, not device data; it still requires a device. The matrix clock is
    // before the fixture schedule starts, so no schedule is in force.
    url: () => `/v1/departures?stop_id=${STOP_A}`,
    attempt: async ({ app, a }) => {
      const res = await app.inject({ url: `/v1/departures?stop_id=${STOP_A}`, headers: a.headers });
      expect(res.statusCode).toBe(503);
    },
  },
  'GET /v1/alerts': {
    // Shared LTC alerts, not device data; it still requires a device. No feed in this app.
    url: () => '/v1/alerts?routes=02',
    attempt: async ({ app, a }) => {
      const res = await app.inject({ url: '/v1/alerts?routes=02', headers: a.headers });
      expect(res.statusCode).toBe(503);
    },
  },
};

describe.skipIf(testDatabaseUrl === undefined)(
  'authorisation matrix (Postgres)',
  { timeout: 30_000 },
  () => {
    let pool: pg.Pool;
    let app: FastifyInstance;
    const registered = new Set<string>();
    let ctx: Ctx;

    beforeAll(async () => {
      pool = await freshTestPool();
      await loadFixtureFeed(pool);
      app = apiApp(pool, testClock().clock);
      app.addHook('onRoute', (route) => {
        const methods = Array.isArray(route.method) ? route.method : [route.method];
        for (const m of methods) registered.add(`${m} ${route.url}`);
      });
      await app.ready();

      const a = await createDevice(app);
      const b = await createDevice(app);
      const send = (method: 'PUT' | 'POST', url: string, payload: object) =>
        app.inject({ method, url, headers: b.headers, payload });
      await send('PUT', '/v1/devices/me/push-token', {
        push_token: 'ExponentPushToken[victim]',
        platform: 'ios',
      });
      await send('PUT', '/v1/settings', {
        arrive_buffer_min: 25,
        heads_up_min: 15,
        home_gap_min: 200,
        quiet_hours: { start_secs: 0, end_secs: 3600 },
        show_class_names: true,
      });
      await send('POST', '/v1/pause', { until: '2026-12-01' });
      await send('PUT', '/v1/places', { places: [{ stop_id: STOP_B, label: 'Home' }] });
      const item = ScheduleItem.parse(
        (await send('POST', '/v1/schedule-items', SAMPLE_ITEM)).json(),
      );
      // Dated today on the test clock, so GET /v1/today would show it if it leaked.
      const bPlanId = await insertPlan(pool, b.id, item.id, '2026-11-25');
      await send('POST', '/v1/feedback', { plan_id: bPlanId, verdict: 'right' });
      await send('POST', '/v1/skips', { date: B_SKIP_DATE, item_id: item.id });
      await pool.query(
        `insert into notification_log (plan_id, kind, sequence, device_id, created_at, status)
         values ($1, 'heads_up', 0, $2, '2026-11-25T13:00:00Z', 'sent')`,
        [bPlanId, b.id],
      );
      // Straight in: B's plan is not in a trip window, so the API would refuse it.
      await pool.query(
        `insert into trip_positions (plan_id, device_id, lat, lon, accuracy_m, recorded_at,
                                     received_at)
         values ($1, $2, 42.98876, -81.23217, 8, '2026-11-25T13:59:00Z', '2026-11-25T13:59:01Z')`,
        [bPlanId, b.id],
      );

      const snapshotB = async (): Promise<Record<string, unknown[]>> => {
        const out: Record<string, unknown[]> = {};
        for (const [table, column] of [
          ['devices', 'id'],
          ['settings', 'device_id'],
          ['places', 'device_id'],
          ['schedule_items', 'device_id'],
          ['feedback', 'device_id'],
          ['commute_plans', 'device_id'],
          ['skips', 'device_id'],
          ['notification_log', 'device_id'],
          ['trip_positions', 'device_id'],
        ] as const) {
          const res = await pool.query(`select * from ${table} where ${column} = $1 order by 1`, [
            b.id,
          ]);
          out[table] = res.rows;
        }
        return out;
      };
      const before = await snapshotB();
      // The victim really has data everywhere, or the matrix proves nothing.
      for (const [table, rows] of Object.entries(before)) {
        expect(rows, table).toHaveLength(1);
      }
      ctx = { app, pool, a, b, bItemId: item.id, bPlanId, snapshotB };
    });
    afterAll(async () => {
      await app.close();
      await (pool as pg.Pool | undefined)?.end();
    });

    it('has a row for every registered route, and no row for a route that does not exist', () => {
      // Fastify adds HEAD for every GET; it runs the GET handler and is covered by its row.
      const routes = [...registered].filter(
        (r) => !(r.startsWith('HEAD ') && registered.has(r.replace(/^HEAD /, 'GET '))),
      );
      expect(routes.length).toBeGreaterThan(10);
      expect(routes.sort()).toEqual(Object.keys(MATRIX).sort());
    });

    for (const [route, row] of Object.entries(MATRIX)) {
      if ('public' in row) continue;
      const [method = '', path = ''] = route.split(' ');

      it(`${route}: device A leaves device B's rows untouched`, async () => {
        const before = await ctx.snapshotB();
        await row.attempt(ctx);
        expect(await ctx.snapshotB()).toEqual(before);
      });

      it(`${route}: requires a valid device secret`, async () => {
        const url = row.url?.(ctx) ?? path;
        const before = await ctx.snapshotB();
        const forged = `${ctx.b.id}.${'A'.repeat(43)}`;
        for (const headers of [{}, { authorization: `Bearer ${forged}` }]) {
          const res = await ctx.app.inject({
            method: method as 'GET',
            url,
            headers,
            ...(method === 'GET' || method === 'DELETE' ? {} : { payload: {} }),
          });
          expect(res.statusCode).toBe(401);
        }
        expect(await ctx.snapshotB()).toEqual(before);
      });
    }
  },
);
