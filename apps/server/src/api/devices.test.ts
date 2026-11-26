import { Writable } from 'node:stream';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ErrorResponse, SettingsResponse } from '@bustle/shared';
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import {
  apiApp,
  createDevice,
  insertPlan,
  SAMPLE_ITEM,
  testClock,
  type TestDevice,
} from './testing.ts';

async function rowCount(pool: pg.Pool, sql: string, params: unknown[] = []): Promise<number> {
  const res = await pool.query<{ n: number }>(`select count(*)::int as n from (${sql}) q`, params);
  return res.rows[0]?.n ?? -1;
}

/** Every column, in every table, that holds a device id: named device_id or referencing devices. */
async function deviceColumns(pool: pg.Pool): Promise<{ table: string; column: string }[]> {
  const res = await pool.query<{ table: string; column: string }>(
    `select table_name as table, column_name as column from information_schema.columns
      where table_schema = 'public' and column_name = 'device_id'
     union
     select kcu.table_name, kcu.column_name
       from information_schema.referential_constraints rc
       join information_schema.key_column_usage kcu on kcu.constraint_name = rc.constraint_name
       join information_schema.constraint_column_usage ccu
         on ccu.constraint_name = rc.unique_constraint_name
      where ccu.table_name = 'devices'
     order by 1, 2`,
  );
  return res.rows;
}

describe.skipIf(testDatabaseUrl === undefined)(
  'devices and auth (Postgres)',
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

    describe('POST /v1/devices', () => {
      it('creates a device with default settings and stores only the hash of the secret', async () => {
        const device = await createDevice(app);
        const stored = await pool.query<Record<string, unknown>>(
          'select * from devices where id = $1',
          [device.id],
        );
        expect(stored.rows).toHaveLength(1);
        const random = device.secret.split('.')[1] ?? '';
        expect(random).toHaveLength(43);
        expect(JSON.stringify(stored.rows)).not.toContain(random);
        expect(stored.rows[0]).toMatchObject({ platform: 'ios', app_version: '1.0.0' });

        const settings = await app.inject({ url: '/v1/settings', headers: device.headers });
        expect(SettingsResponse.parse(settings.json())).toEqual({
          arrive_buffer_min: 10,
          heads_up_min: 10,
          home_gap_min: 180,
          quiet_hours: null,
          show_class_names: false,
          paused_until: null,
        });
      });

      it.each([
        ['an unknown field', { platform: 'ios', app_version: '1.0.0', device_id: 'x' }],
        ['a bad platform', { platform: 'web', app_version: '1.0.0' }],
        ['a missing app version', { platform: 'android' }],
        ['an over-long app version', { platform: 'android', app_version: '1'.repeat(21) }],
      ])('rejects %s with 400 and writes nothing', async (_, payload) => {
        const before = await rowCount(pool, 'select 1 from devices');
        const res = await app.inject({ method: 'POST', url: '/v1/devices', payload });
        expect(res.statusCode).toBe(400);
        expect(ErrorResponse.parse(res.json()).error.code).toBe('invalid_request');
        expect(await rowCount(pool, 'select 1 from devices')).toBe(before);
      });
    });

    describe('bearer authentication', () => {
      it.each([
        ['no header', undefined],
        ['another scheme', 'Basic abc'],
        ['a malformed secret', 'Bearer not-a-secret'],
        ['a bare device id', 'Bearer 00000000-0000-4000-8000-000000000000'],
      ])('rejects %s with 401', async (_, authorization) => {
        const res = await app.inject({
          url: '/v1/settings',
          headers: authorization === undefined ? {} : { authorization },
        });
        expect(res.statusCode).toBe(401);
        expect(ErrorResponse.parse(res.json()).error.code).toBe('unauthorized');
      });

      it("rejects a real device id with another device's secret part", async () => {
        const a = await createDevice(app);
        const b = await createDevice(app);
        const forged = `${a.id}.${b.secret.split('.')[1] ?? ''}`;
        const res = await app.inject({
          url: '/v1/settings',
          headers: { authorization: `Bearer ${forged}` },
        });
        expect(res.statusCode).toBe(401);
      });

      it('refreshes last_seen_at at most hourly', async () => {
        const device = await createDevice(app);
        const lastSeen = async () =>
          (
            await pool.query<{ t: number }>(
              'select extract(epoch from last_seen_at)::int as t from devices where id = $1',
              [device.id],
            )
          ).rows[0]?.t;
        const created = await lastSeen();
        time.set('2026-11-25T14:59:00Z');
        await app.inject({ url: '/v1/settings', headers: device.headers });
        expect(await lastSeen()).toBe(created);
        time.set('2026-11-25T15:00:00Z');
        await app.inject({ url: '/v1/settings', headers: device.headers });
        expect(await lastSeen()).toBe(Date.UTC(2026, 10, 25, 15) / 1000);
        time.set('2026-11-25T14:00:00Z');
      });
    });

    describe('PUT /v1/devices/me/push-token', () => {
      it('stores the token and platform', async () => {
        const device = await createDevice(app);
        const res = await app.inject({
          method: 'PUT',
          url: '/v1/devices/me/push-token',
          headers: device.headers,
          payload: { push_token: 'ExponentPushToken[abc_DEF-123]', platform: 'android' },
        });
        expect(res.statusCode).toBe(204);
        const row = await pool.query('select push_token, platform from devices where id = $1', [
          device.id,
        ]);
        expect(row.rows[0]).toEqual({
          push_token: 'ExponentPushToken[abc_DEF-123]',
          platform: 'android',
        });
      });

      it('moves a token from any other device, so a reinstalled phone is not alerted twice (Q16)', async () => {
        const token = 'ExponentPushToken[moving_token]';
        const [old, fresh, other] = [
          await createDevice(app),
          await createDevice(app),
          await createDevice(app),
        ];
        const register = (d: TestDevice, push_token: string) =>
          app.inject({
            method: 'PUT',
            url: '/v1/devices/me/push-token',
            headers: d.headers,
            payload: { push_token, platform: 'ios' },
          });
        expect((await register(old, token)).statusCode).toBe(204);
        expect((await register(other, 'ExponentPushToken[someone_else]')).statusCode).toBe(204);
        expect((await register(fresh, token)).statusCode).toBe(204);
        const tokens = await pool.query<{ id: string; push_token: string | null }>(
          'select id, push_token from devices where id = any($1)',
          [[old.id, fresh.id, other.id]],
        );
        const byId = new Map(tokens.rows.map((r) => [r.id, r.push_token]));
        expect(byId.get(old.id)).toBeNull();
        expect(byId.get(fresh.id)).toBe(token);
        expect(byId.get(other.id)).toBe('ExponentPushToken[someone_else]');
        // Registering the same token again on its own device keeps it.
        expect((await register(fresh, token)).statusCode).toBe(204);
        const again = await pool.query('select push_token from devices where id = $1', [fresh.id]);
        expect(again.rows[0]).toEqual({ push_token: token });
      });

      it.each([
        ['not an Expo token', { push_token: 'abc', platform: 'ios' }],
        ['an unknown field', { push_token: 'ExpoPushToken[a]', platform: 'ios', id: 'x' }],
      ])('rejects %s', async (_, payload) => {
        const device = await createDevice(app);
        const res = await app.inject({
          method: 'PUT',
          url: '/v1/devices/me/push-token',
          headers: device.headers,
          payload,
        });
        expect(res.statusCode).toBe(400);
      });
    });

    describe('DELETE /v1/devices/me', () => {
      it('every column holding a device id cascades from devices on delete', async () => {
        const columns = await deviceColumns(pool);
        expect(columns.length).toBeGreaterThanOrEqual(4);
        const fks = await pool.query<{ table: string; column: string }>(
          `select con.conrelid::regclass::text as table, att.attname as column
           from pg_constraint con
           join pg_attribute att on att.attrelid = con.conrelid and att.attnum = any(con.conkey)
          where con.contype = 'f' and con.confrelid = 'devices'::regclass
            and con.confdeltype = 'c'`,
        );
        for (const c of columns) expect(fks.rows).toContainEqual(c);
      });

      it('removes every row that references the device, and nothing of another device', async () => {
        const victim = await createDevice(app);
        const bystander = await createDevice(app);
        for (const d of [victim, bystander]) {
          const item = await app.inject({
            method: 'POST',
            url: '/v1/schedule-items',
            headers: d.headers,
            payload: SAMPLE_ITEM,
          });
          const planId = await insertPlan(pool, d.id, item.json<{ id: string }>().id);
          const fb = await app.inject({
            method: 'POST',
            url: '/v1/feedback',
            headers: d.headers,
            payload: { plan_id: planId, verdict: 'bus_late' },
          });
          expect(fb.statusCode).toBe(204);
          await pool.query(
            `insert into places (device_id, position, stop_id, walk_minutes) values ($1, 0, 'X', 4)`,
            [d.id],
          );
          await pool.query(
            `insert into skips (device_id, date, item_id, created_at) values ($1, '2027-01-06', $2, now())`,
            [d.id, item.json<{ id: string }>().id],
          );
          await pool.query(
            `insert into notification_log (plan_id, kind, sequence, device_id, created_at, status)
             values ($1, 'heads_up', 0, $2, now(), 'sent')`,
            [planId, d.id],
          );
        }
        const columns = await deviceColumns(pool);
        const referencing = async (id: string) => {
          let total = 0;
          for (const { table, column } of columns) {
            // Names come from the catalogue, not from input.
            total += await rowCount(pool, `select 1 from "${table}" where "${column}" = $1`, [id]);
          }
          return total;
        };
        // settings + places + schedule_items + feedback + commute_plans + notification_log
        // + skips.
        expect(await referencing(victim.id)).toBe(7);
        const bystanderBefore = await referencing(bystander.id);

        const res = await app.inject({
          method: 'DELETE',
          url: '/v1/devices/me',
          headers: victim.headers,
        });
        expect(res.statusCode).toBe(204);
        expect(await referencing(victim.id)).toBe(0);
        expect(await rowCount(pool, 'select 1 from devices where id = $1', [victim.id])).toBe(0);
        expect(await referencing(bystander.id)).toBe(bystanderBefore);

        const after = await app.inject({ url: '/v1/settings', headers: victim.headers });
        expect(after.statusCode).toBe(401);
      });
    });

    describe('rate limits', () => {
      it('limits device creation per IP, with Retry-After and the standard error', async () => {
        const create = (ip: string) =>
          app.inject({
            method: 'POST',
            url: '/v1/devices',
            remoteAddress: ip,
            payload: { platform: 'ios', app_version: '1.0.0' },
          });
        for (let i = 0; i < 20; i++) expect((await create('192.0.2.1')).statusCode).toBe(201);
        const limited = await create('192.0.2.1');
        expect(limited.statusCode).toBe(429);
        expect(ErrorResponse.parse(limited.json()).error.code).toBe('rate_limited');
        expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
        expect((await create('192.0.2.2')).statusCode).toBe(201);
      });

      it('limits feedback per device', async () => {
        const device = await createDevice(app);
        const other = await createDevice(app);
        const planOf = async (d: typeof device) => {
          const item = await app.inject({
            method: 'POST',
            url: '/v1/schedule-items',
            headers: d.headers,
            payload: SAMPLE_ITEM,
          });
          return insertPlan(pool, d.id, item.json<{ id: string }>().id);
        };
        const plans = new Map([
          [device.id, await planOf(device)],
          [other.id, await planOf(other)],
        ]);
        const send = (d: typeof device) =>
          app.inject({
            method: 'POST',
            url: '/v1/feedback',
            headers: d.headers,
            payload: { plan_id: plans.get(d.id), verdict: 'right' },
          });
        for (let i = 0; i < 20; i++) expect((await send(device)).statusCode).toBe(204);
        expect((await send(device)).statusCode).toBe(429);
        expect((await send(other)).statusCode).toBe(204);
      });

      it('limits every authenticated route per device', async () => {
        const device = await createDevice(app);
        for (let i = 0; i < 120; i++) {
          const res = await app.inject({ url: '/v1/settings', headers: device.headers });
          expect(res.statusCode).toBe(200);
        }
        const res = await app.inject({ url: '/v1/schedule-items', headers: device.headers });
        expect(res.statusCode).toBe(429);
      });

      it('limits every request per IP, including unknown routes', async () => {
        const ip = '198.51.100.7';
        for (let i = 0; i < 600; i++) {
          await app.inject({ url: i % 2 === 0 ? '/v1/health' : '/v1/nope', remoteAddress: ip });
        }
        expect((await app.inject({ url: '/v1/health', remoteAddress: ip })).statusCode).toBe(429);
        time.set('2026-11-25T14:01:00Z');
        expect((await app.inject({ url: '/v1/health', remoteAddress: ip })).statusCode).toBe(200);
        time.set('2026-11-25T14:00:00Z');
      });
    });
  },
);

describe.skipIf(testDatabaseUrl === undefined)('logging (Postgres)', { timeout: 30_000 }, () => {
  it('logs requests without secrets, push tokens, labels or rooms', async () => {
    const pool = await freshTestPool();
    let output = '';
    const stream = new Writable({
      write(chunk: Buffer, _enc, done) {
        output += chunk.toString();
        done();
      },
    });
    const app = apiApp(pool, testClock().clock, { level: 'trace', stream });
    try {
      const device = await createDevice(app);
      const token = 'ExponentPushToken[pushTokenValue123]';
      await app.inject({
        method: 'PUT',
        url: '/v1/devices/me/push-token',
        headers: device.headers,
        payload: { push_token: token, platform: 'ios' },
      });
      const item = await app.inject({
        method: 'POST',
        url: '/v1/schedule-items',
        headers: device.headers,
        payload: { ...SAMPLE_ITEM, label: 'PRIVATELABEL', room: 'ROOM9Z' },
      });
      expect(item.statusCode).toBe(201);
      await app.inject({
        method: 'POST',
        url: '/v1/schedule-items',
        headers: device.headers,
        payload: { ...SAMPLE_ITEM, label: 'PRIVATELABEL', end_secs: 0 },
      });

      expect(output).toContain('"reqId"');
      const random = device.secret.split('.')[1] ?? '';
      for (const s of [random, 'pushTokenValue123', 'PRIVATELABEL', 'ROOM9Z']) {
        expect(output).not.toContain(s);
      }
    } finally {
      await app.close();
      await pool.end();
    }
  });
});
