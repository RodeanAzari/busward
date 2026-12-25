import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ErrorResponse,
  Places,
  ScheduleItem,
  ScheduleItemsResponse,
  SettingsResponse,
  StopsResponse,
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

const SETTINGS = {
  arrive_buffer_min: 15,
  heads_up_min: 5,
  home_gap_min: 120,
  quiet_hours: { start_secs: 23 * 3600, end_secs: 7 * 3600 },
  show_class_names: true,
};

describe.skipIf(testDatabaseUrl === undefined)(
  'user data routes (Postgres)',
  { timeout: 30_000 },
  () => {
    let pool: pg.Pool;
    const time = testClock();
    let app: ReturnType<typeof apiApp>;
    beforeAll(async () => {
      pool = await freshTestPool();
      app = apiApp(pool, time.clock);
    });
    afterAll(async () => {
      await app.close();
      await (pool as pg.Pool | undefined)?.end();
    });

    const call = (
      d: TestDevice,
      method: 'GET' | 'PUT' | 'POST' | 'DELETE',
      url: string,
      payload?: unknown,
    ) =>
      app.inject({
        method,
        url,
        headers: d.headers,
        ...(payload === undefined ? {} : { payload: payload as object }),
      });

    describe('settings', () => {
      it('PUT replaces the settings and GET returns them; quiet hours may wrap midnight', async () => {
        const d = await createDevice(app);
        const put = await call(d, 'PUT', '/v1/settings', SETTINGS);
        expect(put.statusCode).toBe(200);
        const expected = { ...SETTINGS, paused_until: null };
        expect(SettingsResponse.parse(put.json())).toEqual(expected);
        expect(SettingsResponse.parse((await call(d, 'GET', '/v1/settings')).json())).toEqual(
          expected,
        );
        const off = await call(d, 'PUT', '/v1/settings', { ...SETTINGS, quiet_hours: null });
        expect(SettingsResponse.parse(off.json()).quiet_hours).toBeNull();
      });

      it.each([
        ['a missing field', { ...SETTINGS, show_class_names: undefined }],
        ['an unknown field', { ...SETTINGS, paused_until: '2027-01-01' }],
        ['a negative buffer', { ...SETTINGS, arrive_buffer_min: -1 }],
        ['a buffer over an hour', { ...SETTINGS, arrive_buffer_min: 61 }],
        ['a zero heads-up', { ...SETTINGS, heads_up_min: 0 }],
        ['a fractional gap', { ...SETTINGS, home_gap_min: 90.5 }],
        [
          'quiet hours that start and end together',
          { ...SETTINGS, quiet_hours: { start_secs: 0, end_secs: 0 } },
        ],
        [
          'quiet hours past midnight',
          { ...SETTINGS, quiet_hours: { start_secs: 0, end_secs: 86_400 } },
        ],
      ])('rejects %s and leaves the settings unchanged', async (_, payload) => {
        const d = await createDevice(app);
        const before = (await call(d, 'GET', '/v1/settings')).json<unknown>();
        const res = await call(d, 'PUT', '/v1/settings', payload);
        expect(res.statusCode).toBe(400);
        expect(ErrorResponse.parse(res.json()).error.code).toBe('invalid_request');
        expect((await call(d, 'GET', '/v1/settings')).json()).toEqual(before);
      });
    });

    describe('POST /v1/pause', () => {
      it('pauses until a date in Toronto terms and resumes with null', async () => {
        const d = await createDevice(app);
        // 22:00 on 2026-11-25 in Toronto, already 2026-11-26 in UTC: tomorrow is still valid.
        time.set('2026-11-26T03:00:00Z');
        try {
          const res = await call(d, 'POST', '/v1/pause', { until: '2026-11-26' });
          expect(res.statusCode).toBe(200);
          expect(SettingsResponse.parse(res.json()).paused_until).toBe('2026-11-26');
          const resumed = await call(d, 'POST', '/v1/pause', { until: null });
          expect(SettingsResponse.parse(resumed.json()).paused_until).toBeNull();
        } finally {
          time.set('2026-11-25T14:00:00Z');
        }
      });

      it('PUT /v1/settings keeps the pause', async () => {
        const d = await createDevice(app);
        await call(d, 'POST', '/v1/pause', { until: '2026-12-01' });
        const res = await call(d, 'PUT', '/v1/settings', SETTINGS);
        expect(SettingsResponse.parse(res.json()).paused_until).toBe('2026-12-01');
      });

      it.each([
        ['today', '2026-11-25'],
        ['the past', '2026-11-01'],
        ['more than 400 days ahead', '2027-12-31'],
        ['not a date', '2026-13-01'],
      ])('rejects a date in %s', async (_, until) => {
        const d = await createDevice(app);
        const res = await call(d, 'POST', '/v1/pause', { until });
        expect(res.statusCode).toBe(400);
        const settings = SettingsResponse.parse((await call(d, 'GET', '/v1/settings')).json());
        expect(settings.paused_until).toBeNull();
      });

      it('accepts exactly 400 days ahead', async () => {
        const d = await createDevice(app);
        const res = await call(d, 'POST', '/v1/pause', { until: '2027-12-30' });
        expect(res.statusCode).toBe(200);
      });
    });

    // Ordered: the first test runs before any feed is loaded.
    describe('stops and places', () => {
      it('answers 503 when no static feed is loaded', async () => {
        const d = await createDevice(app);
        const stops = await call(d, 'GET', '/v1/stops');
        expect(stops.statusCode).toBe(503);
        expect(ErrorResponse.parse(stops.json()).error.code).toBe('no_static_feed');
        const places = await call(d, 'PUT', '/v1/places', { places: [{ stop_id: STOP_A }] });
        expect(places.statusCode).toBe(503);
        // Clearing the list needs no stop data.
        expect((await call(d, 'PUT', '/v1/places', { places: [] })).statusCode).toBe(200);
      });

      it('GET /v1/stops serves the upcoming version before it starts, boarding stops only', async () => {
        await loadFixtureFeed(pool);
        const fv = await pool.query<{ id: number }>('select id from feed_versions');
        const versionId = fv.rows[0]?.id;
        await pool.query(
          `insert into stops (feed_version_id, stop_id, name, lat, lon, location_type)
         values ($1, 'STATION1', 'A station', 42.9, -81.2, 1)`,
          [versionId],
        );
        const d = await createDevice(app);
        const res = await call(d, 'GET', '/v1/stops');
        expect(res.statusCode).toBe(200);
        const body = StopsResponse.parse(res.json());
        expect(body.feed_version).toBe('2026 November_20261111');
        expect(body.stops).toHaveLength(287);
        expect(body.stops.find((s) => s.stop_id === STOP_A)).toEqual({
          stop_id: STOP_A,
          code: '60',
          name: 'Adelaide at SE Osgoode NB - #60',
          lat: 42.93825,
          lon: -81.209242,
        });
        expect(body.stops.some((s) => s.stop_id === 'STATION1')).toBe(false);
        expect(res.headers['cache-control']).toBe('private, max-age=3600');

        const again = await app.inject({
          url: '/v1/stops',
          headers: { ...d.headers, 'if-none-match': String(res.headers.etag) },
        });
        expect(again.statusCode).toBe(304);
        expect(again.body).toBe('');
      });

      it('stores up to three home stops in order, with default walk minutes', async () => {
        const d = await createDevice(app);
        const res = await call(d, 'PUT', '/v1/places', {
          places: [{ stop_id: STOP_B, walk_minutes: 7, label: 'Home' }, { stop_id: STOP_A }],
        });
        expect(res.statusCode).toBe(200);
        const expected = {
          places: [
            { stop_id: STOP_B, walk_minutes: 7, label: 'Home' },
            { stop_id: STOP_A, walk_minutes: 4, label: null },
          ],
        };
        expect(Places.parse(res.json())).toEqual(expected);
        expect(Places.parse((await call(d, 'GET', '/v1/places')).json())).toEqual(expected);

        const replaced = await call(d, 'PUT', '/v1/places', { places: [{ stop_id: STOP_A }] });
        expect(Places.parse(replaced.json()).places).toHaveLength(1);
        expect(Places.parse((await call(d, 'GET', '/v1/places')).json()).places).toEqual([
          { stop_id: STOP_A, walk_minutes: 4, label: null },
        ]);
      });

      it.each([
        ['an unknown stop', 422, [{ stop_id: STOP_A }, { stop_id: 'NOSUCHSTOP' }]],
        ['a station', 422, [{ stop_id: 'STATION1' }]],
        ['four stops', 400, [STOP_A, STOP_B, 'C', 'D'].map((s) => ({ stop_id: s }))],
        ['a repeated stop', 400, [{ stop_id: STOP_A }, { stop_id: STOP_A }]],
        ['a walk over an hour', 400, [{ stop_id: STOP_A, walk_minutes: 61 }]],
        ['a blank label', 400, [{ stop_id: STOP_A, label: '   ' }]],
        ['a 41-character label', 400, [{ stop_id: STOP_A, label: 'x'.repeat(41) }]],
      ])('rejects %s and keeps the old list', async (_, status, places) => {
        const d = await createDevice(app);
        await call(d, 'PUT', '/v1/places', { places: [{ stop_id: STOP_B }] });
        const res = await call(d, 'PUT', '/v1/places', { places });
        expect(res.statusCode).toBe(status);
        expect(Places.parse((await call(d, 'GET', '/v1/places')).json()).places).toEqual([
          { stop_id: STOP_B, walk_minutes: 4, label: null },
        ]);
      });

      it('uses the version in force once it starts', async () => {
        const d = await createDevice(app);
        time.set('2026-12-01T14:00:00Z');
        try {
          const res = await call(d, 'GET', '/v1/stops');
          expect(StopsResponse.parse(res.json()).feed_version).toBe('2026 November_20261111');
          time.set('2027-02-07T14:00:00Z'); // the day after it ends
          expect((await call(d, 'GET', '/v1/stops')).statusCode).toBe(503);
        } finally {
          time.set('2026-11-25T14:00:00Z');
        }
      });
    });

    describe('schedule items', () => {
      it('creates with defaults, lists, replaces and deletes', async () => {
        const d = await createDevice(app);
        const created = await call(d, 'POST', '/v1/schedule-items', SAMPLE_ITEM);
        expect(created.statusCode).toBe(201);
        const item = ScheduleItem.parse(created.json());
        expect(item).toEqual({
          ...SAMPLE_ITEM,
          id: item.id,
          interval_weeks: 1,
          exdates: [],
          kind: 'class',
        });
        const list = ScheduleItemsResponse.parse(
          (await call(d, 'GET', '/v1/schedule-items')).json(),
        );
        expect(list.items).toEqual([item]);

        const changed = {
          ...SAMPLE_ITEM,
          room: null,
          weekdays: [2],
          interval_weeks: 2,
          exdates: ['2027-02-16', '2027-01-19'],
          kind: 'exam' as const,
        };
        const put = await call(d, 'PUT', `/v1/schedule-items/${item.id}`, changed);
        expect(put.statusCode).toBe(200);
        expect(ScheduleItem.parse(put.json())).toEqual({ ...changed, id: item.id });

        const del = await call(d, 'DELETE', `/v1/schedule-items/${item.id}`);
        expect(del.statusCode).toBe(204);
        expect(
          ScheduleItemsResponse.parse((await call(d, 'GET', '/v1/schedule-items')).json()).items,
        ).toEqual([]);
        expect((await call(d, 'DELETE', `/v1/schedule-items/${item.id}`)).statusCode).toBe(404);
        expect(
          (await call(d, 'PUT', `/v1/schedule-items/${item.id}`, SAMPLE_ITEM)).statusCode,
        ).toBe(404);
      });

      it('accepts boundary values: 40-character label, midnight start, end at 24:00', async () => {
        const d = await createDevice(app);
        const res = await call(d, 'POST', '/v1/schedule-items', {
          ...SAMPLE_ITEM,
          label: 'x'.repeat(40),
          start_secs: 0,
          end_secs: 86_400,
          first_date: '2027-01-06',
          last_date: '2027-01-06',
        });
        expect(res.statusCode).toBe(201);
      });

      it('treats a malformed id as not found', async () => {
        const d = await createDevice(app);
        const res = await call(d, 'DELETE', `/v1/schedule-items/not-a-uuid`);
        expect(res.statusCode).toBe(404);
        expect(ErrorResponse.parse(res.json()).error.code).toBe('not_found');
      });

      it.each([
        ['a 41-character label', { label: 'x'.repeat(41) }],
        ['a blank label', { label: '  ' }],
        ['an end before the start', { end_secs: SAMPLE_ITEM.start_secs }],
        ['a last date before the first', { last_date: '2027-01-05' }],
        ['weekday 0', { weekdays: [0, 1] }],
        ['weekday 8', { weekdays: [8] }],
        ['no weekdays', { weekdays: [] }],
        ['a repeated weekday', { weekdays: [1, 1] }],
        [
          '61 exception dates',
          {
            exdates: Array.from({ length: 61 }, (_, i) =>
              Temporal.PlainDate.from('2027-01-01').add({ days: i }).toString(),
            ),
          },
        ],
        ['a repeated exception date', { exdates: ['2027-01-11', '2027-01-11'] }],
        ['an unknown kind', { kind: 'lab' }],
        ['a building code with a space', { building_code: 'M C' }],
        ['an interval of 0 weeks', { interval_weeks: 0 }],
        ['a fractional start', { start_secs: 3600.5 }],
        ['an unknown field', { device_id: '00000000-0000-4000-8000-000000000000' }],
        ['an id in the body', { id: '00000000-0000-4000-8000-000000000000' }],
      ])('rejects %s on create and on replace', async (_, change) => {
        const d = await createDevice(app);
        const bad = { ...SAMPLE_ITEM, ...change };
        const post = await call(d, 'POST', '/v1/schedule-items', bad);
        expect(post.statusCode).toBe(400);
        expect(ErrorResponse.parse(post.json()).error.code).toBe('invalid_request');
        const item = ScheduleItem.parse(
          (await call(d, 'POST', '/v1/schedule-items', SAMPLE_ITEM)).json(),
        );
        const put = await call(d, 'PUT', `/v1/schedule-items/${item.id}`, bad);
        expect(put.statusCode).toBe(400);
        const list = ScheduleItemsResponse.parse(
          (await call(d, 'GET', '/v1/schedule-items')).json(),
        );
        expect(list.items).toEqual([item]);
      });

      it('allows 60 items per device and refuses the 61st', async () => {
        const d = await createDevice(app);
        await pool.query(
          `insert into schedule_items (id, device_id, label, building_code, weekdays, start_secs,
           end_secs, first_date, last_date, exdates, kind)
         select gen_random_uuid(), $1, 'Class', 'MC', '{1}', 32400, 36000, '2027-01-06',
                '2027-04-07', '{}', 'class' from generate_series(1, 59)`,
          [d.id],
        );
        expect((await call(d, 'POST', '/v1/schedule-items', SAMPLE_ITEM)).statusCode).toBe(201);
        const res = await call(d, 'POST', '/v1/schedule-items', SAMPLE_ITEM);
        expect(res.statusCode).toBe(409);
        expect(ErrorResponse.parse(res.json()).error.code).toBe('limit_reached');
      });

      it('holds the limit while another create for the device is still uncommitted', async () => {
        const d = await createDevice(app);
        const insert = (n: number) =>
          `insert into schedule_items (id, device_id, label, building_code, weekdays, start_secs,
             end_secs, first_date, last_date, exdates, kind)
           select gen_random_uuid(), $1, 'Class', 'MC', '{1}', 32400, 36000, '2027-01-06',
                  '2027-04-07', '{}', 'class' from generate_series(1, ${String(n)})`;
        await pool.query(insert(59), [d.id]);
        // A concurrent create, as the route does it: lock the device, add the 60th item.
        const other = await pool.connect();
        let pending: ReturnType<typeof call> | undefined;
        try {
          await other.query('begin');
          await other.query('select 1 from devices where id = $1 for update', [d.id]);
          await other.query(insert(1), [d.id]);
          pending = call(d, 'POST', '/v1/schedule-items', SAMPLE_ITEM);
          const state = { answered: false };
          void pending.then(() => (state.answered = true));
          // Commit once the request is waiting on the lock (or, if it never waits, answered).
          for (let i = 0; i < 100 && !state.answered; i++) {
            const waiting = await pool.query<{ n: number }>(
              `select count(*)::int as n from pg_stat_activity
                where datname = current_database() and wait_event_type = 'Lock'`,
            );
            if ((waiting.rows[0]?.n ?? 0) > 0) break;
            await new Promise((r) => setTimeout(r, 20));
          }
          await other.query('commit');
        } finally {
          other.release();
        }
        expect((await pending).statusCode).toBe(409);
        const n = await pool.query<{ n: number }>(
          'select count(*)::int as n from schedule_items where device_id = $1',
          [d.id],
        );
        expect(n.rows[0]?.n).toBe(60);
      });
    });

    describe('POST /v1/feedback', () => {
      it('stores one verdict per plan for the device; a second answer replaces the first', async () => {
        const d = await createDevice(app);
        const item = (await call(d, 'POST', '/v1/schedule-items', SAMPLE_ITEM)).json<{
          id: string;
        }>();
        const plan = await insertPlan(pool, d.id, item.id);
        expect(
          (await call(d, 'POST', '/v1/feedback', { plan_id: plan, verdict: 'bus_full' }))
            .statusCode,
        ).toBe(204);
        expect(
          (await call(d, 'POST', '/v1/feedback', { plan_id: plan, verdict: 'bus_never_came' }))
            .statusCode,
        ).toBe(204);
        const rows = await pool.query(
          'select device_id, verdict from feedback where plan_id = $1',
          [plan],
        );
        expect(rows.rows).toEqual([{ device_id: d.id, verdict: 'bus_never_came' }]);
      });

      it('answers 404 for a plan that does not exist or belongs to another device', async () => {
        const d = await createDevice(app);
        const other = await createDevice(app);
        const item = (await call(other, 'POST', '/v1/schedule-items', SAMPLE_ITEM)).json<{
          id: string;
        }>();
        const othersPlan = await insertPlan(pool, other.id, item.id);
        for (const plan_id of [crypto.randomUUID(), othersPlan]) {
          const res = await call(d, 'POST', '/v1/feedback', { plan_id, verdict: 'right' });
          expect(res.statusCode).toBe(404);
        }
        const rows = await pool.query('select 1 from feedback where device_id = $1', [d.id]);
        expect(rows.rows).toHaveLength(0);
      });

      it.each([
        ['an unknown verdict', { plan_id: crypto.randomUUID(), verdict: 'meh' }],
        ['a plan id that is not a uuid', { plan_id: '42', verdict: 'right' }],
        ['an unknown field', { plan_id: crypto.randomUUID(), verdict: 'right', note: 'x' }],
      ])('rejects %s', async (_, payload) => {
        const d = await createDevice(app);
        const res = await call(d, 'POST', '/v1/feedback', payload);
        expect(res.statusCode).toBe(400);
      });
    });
  },
);
