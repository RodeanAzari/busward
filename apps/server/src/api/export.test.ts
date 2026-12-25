import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DeviceExport, ErrorResponse, ScheduleItem } from '@busward/shared';
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import {
  apiApp,
  createDevice,
  deviceColumns,
  insertPlan,
  loadFixtureFeed,
  SAMPLE_ITEM,
  STOP_A,
  testClock,
  type TestDevice,
} from './testing.ts';

/** Export key for each table that holds a device id (§9: export must cover every one). */
const EXPORT_KEY: Record<string, keyof DeviceExport> = {
  devices: 'device',
  settings: 'settings',
  places: 'places',
  schedule_items: 'schedule_items',
  skips: 'skips',
  commute_plans: 'commute_plans',
  notification_log: 'notification_log',
  feedback: 'feedback',
  trip_positions: 'trip_positions',
};

describe.skipIf(testDatabaseUrl === undefined)(
  'GET /v1/devices/me/export (Postgres)',
  { timeout: 30_000 },
  () => {
    let pool: pg.Pool;
    const time = testClock();
    let app: ReturnType<typeof apiApp>;

    /** A device with a row in every user table, made through the API where a route exists. */
    async function seed(d: TestDevice, token: string) {
      const send = (method: 'PUT' | 'POST', url: string, payload: object) =>
        app.inject({ method, url, headers: d.headers, payload });
      expect(
        (await send('PUT', '/v1/devices/me/push-token', { push_token: token, platform: 'android' }))
          .statusCode,
      ).toBe(204);
      await send('PUT', '/v1/settings', {
        arrive_buffer_min: 15,
        heads_up_min: 5,
        home_gap_min: 120,
        quiet_hours: { start_secs: 82_800, end_secs: 25_200 },
        show_class_names: true,
      });
      await send('POST', '/v1/pause', { until: '2026-12-01' });
      await send('PUT', '/v1/places', { places: [{ stop_id: STOP_A, walk_minutes: 6 }] });
      const item = ScheduleItem.parse(
        (await send('POST', '/v1/schedule-items', SAMPLE_ITEM)).json(),
      );
      const planId = await insertPlan(pool, d.id, item.id, '2026-11-25');
      expect(
        (await send('POST', '/v1/feedback', { plan_id: planId, verdict: 'bus_late' })).statusCode,
      ).toBe(204);
      expect((await send('POST', '/v1/skips', { date: '2026-12-02' })).statusCode).toBe(201);
      // A past skip: GET /v1/skips hides it, but we still hold it, so the export shows it.
      await pool.query(
        `insert into skips (device_id, date, item_id, created_at)
         values ($1, '2026-11-20', $2, '2026-11-19T12:00:00Z')`,
        [d.id, item.id],
      );
      await pool.query(
        `insert into notification_log (plan_id, kind, sequence, device_id, created_at, sent_at,
                                       status, ticket_id)
         values ($1, 'heads_up', 0, $2, '2026-11-25T13:00:00Z', '2026-11-25T13:00:01Z', 'sent',
                 'ticket-1')`,
        [planId, d.id],
      );
      // Straight in: the API takes positions only inside a real commute's trip window.
      await pool.query(
        `insert into trip_positions (plan_id, device_id, lat, lon, accuracy_m, recorded_at,
                                     received_at)
         values ($1, $2, 42.98876, -81.23217, 12.5, '2026-11-25T13:59:30Z',
                 '2026-11-25T13:59:31Z')`,
        [planId, d.id],
      );
      return { item, planId };
    }

    const exportOf = (d: TestDevice) =>
      app.inject({ url: '/v1/devices/me/export', headers: d.headers });

    let d: TestDevice;
    let other: TestDevice;
    let mine: Awaited<ReturnType<typeof seed>>;
    let theirs: Awaited<ReturnType<typeof seed>>;

    beforeAll(async () => {
      pool = await freshTestPool();
      await loadFixtureFeed(pool);
      app = apiApp(pool, time.clock);
      d = await createDevice(app);
      other = await createDevice(app);
      mine = await seed(d, 'ExponentPushToken[mine]');
      theirs = await seed(other, 'ExponentPushToken[theirs]');
    });
    afterAll(async () => {
      await app.close();
      await (pool as pg.Pool | undefined)?.end();
    });

    it('returns everything held for the device, exactly', async () => {
      const res = await exportOf(d);
      expect(res.statusCode).toBe(200);
      const body = DeviceExport.parse(res.json());
      expect(body.exported_at).toBe('2026-11-25T14:00:00Z');
      expect(body.device).toEqual({
        id: d.id,
        platform: 'android',
        push_token: 'ExponentPushToken[mine]',
        app_version: '1.0.0',
        created_at: '2026-11-25T14:00:00Z',
        last_seen_at: '2026-11-25T14:00:00Z',
      });
      expect(body.settings).toEqual({
        arrive_buffer_min: 15,
        heads_up_min: 5,
        home_gap_min: 120,
        quiet_hours: { start_secs: 82_800, end_secs: 25_200 },
        show_class_names: true,
        paused_until: '2026-12-01',
      });
      expect(body.places).toEqual([{ stop_id: STOP_A, walk_minutes: 6, label: null }]);
      expect(body.schedule_items).toEqual([mine.item]);
      expect(body.skips).toEqual([
        { date: '2026-11-20', item_id: mine.item.id },
        { date: '2026-12-02', item_id: null },
      ]);
      expect(body.commute_plans).toEqual([
        {
          id: mine.planId,
          service_date: '2026-11-25',
          item_id: mine.item.id,
          kind: 'outbound',
          state: 'NO_ROUTE',
          target_at: '2026-11-25T14:20:00Z',
          leave_at: null,
          plan: { status: 'NO_ROUTE' },
          monitor: null,
          feed_version_id: expect.any(Number) as number,
          updated_at: '2026-11-25T08:00:00Z',
        },
      ]);
      expect(body.notification_log).toEqual([
        {
          plan_id: mine.planId,
          kind: 'heads_up',
          sequence: 0,
          created_at: '2026-11-25T13:00:00Z',
          sent_at: '2026-11-25T13:00:01Z',
          status: 'sent',
          ticket_id: 'ticket-1',
          error: null,
        },
      ]);
      expect(body.feedback).toEqual([
        {
          id: expect.any(String) as string,
          plan_id: mine.planId,
          verdict: 'bus_late',
          created_at: '2026-11-25T14:00:00Z',
        },
      ]);
      expect(body.trip_positions).toEqual([
        {
          plan_id: mine.planId,
          lat: 42.98876,
          lon: -81.23217,
          accuracy_m: 12.5,
          recorded_at: '2026-11-25T13:59:30Z',
          received_at: '2026-11-25T13:59:31Z',
        },
      ]);
    });

    it('never includes the secret or its hash', async () => {
      const res = await exportOf(d);
      const hash = await pool.query<{ secret_hash: string }>(
        'select secret_hash from devices where id = $1',
        [d.id],
      );
      expect(res.body).not.toContain(hash.rows[0]?.secret_hash);
      expect(res.body).not.toContain(d.secret.split('.')[1]);
      expect(res.body).not.toContain('secret');
    });

    it("covers every table holding a device id, with exactly the device's row count", async () => {
      const body = DeviceExport.parse((await exportOf(d)).json());
      const columns = await deviceColumns(pool);
      // devices itself is keyed by id, not device_id.
      columns.push({ table: 'devices', column: 'id' });
      expect(columns.map((c) => c.table).sort()).toEqual(Object.keys(EXPORT_KEY).sort());
      for (const { table, column } of columns) {
        const key = EXPORT_KEY[table];
        if (key === undefined) throw new Error(`no export key for ${table}`);
        // Names come from the catalogue, not from input.
        const n = await pool.query<{ n: number }>(
          `select count(*)::int as n from "${table}" where "${column}" = $1`,
          [d.id],
        );
        const value = body[key];
        expect(Array.isArray(value) ? value.length : 1, table).toBe(n.rows[0]?.n);
      }
    });

    it("contains none of another device's rows", async () => {
      const res = await exportOf(d);
      for (const s of [other.id, theirs.item.id, theirs.planId, 'ExponentPushToken[theirs]']) {
        expect(res.body).not.toContain(s);
      }
    });

    it('leaves out feedback the retention job has unlinked from the device', async () => {
      await pool.query(`update feedback set device_id = null, plan_id = null where plan_id = $1`, [
        mine.planId,
      ]);
      try {
        expect(DeviceExport.parse((await exportOf(d)).json()).feedback).toEqual([]);
      } finally {
        await pool.query(
          `update feedback set device_id = $1, plan_id = $2 where device_id is null`,
          [d.id, mine.planId],
        );
      }
    });

    it('exports a new device with nothing but its defaults', async () => {
      const fresh = await createDevice(app);
      const body = DeviceExport.parse((await exportOf(fresh)).json());
      expect(body.device.push_token).toBeNull();
      expect(body.settings.arrive_buffer_min).toBe(10);
      for (const key of [
        'places',
        'schedule_items',
        'skips',
        'commute_plans',
        'notification_log',
        'feedback',
        'trip_positions',
      ] as const) {
        expect(body[key], key).toEqual([]);
      }
    });

    it.each([
      ['no header', {}],
      [
        'a forged secret',
        { authorization: `Bearer 00000000-0000-4000-8000-000000000000.${'A'.repeat(43)}` },
      ],
    ])('requires a valid device secret: %s', async (_, headers) => {
      const res = await app.inject({ url: '/v1/devices/me/export', headers });
      expect(res.statusCode).toBe(401);
      expect(ErrorResponse.parse(res.json()).error.code).toBe('unauthorized');
    });
  },
);
