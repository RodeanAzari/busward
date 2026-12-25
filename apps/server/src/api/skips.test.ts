// Skip routes (CLAUDE.md §2.4 item 8, §7.2, §10.3): validation, ownership, Toronto dates and
// plan states. How skips change planning is in engine/plan-device-skips.test.ts.

import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ErrorResponse, SkipPlanResponse, SkipsResponse } from '@busward/shared';
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import {
  apiApp,
  createDevice,
  insertPlan,
  SAMPLE_ITEM,
  testClock,
  type TestDevice,
} from './testing.ts';

describe.skipIf(testDatabaseUrl === undefined)(
  'skip routes (Postgres)',
  { timeout: 30_000 },
  () => {
    let pool: pg.Pool;
    // 2026-12-01 07:00 in Toronto.
    const time = testClock('2026-12-01T12:00:00Z');
    const changed: string[] = [];
    let app: ReturnType<typeof apiApp>;
    let d: TestDevice;
    let itemId: string;

    beforeAll(async () => {
      pool = await freshTestPool();
      app = apiApp(
        pool,
        time.clock,
        undefined,
        () => null,
        (id) => changed.push(id),
      );
    });
    afterAll(async () => {
      await app.close();
      await (pool as pg.Pool | undefined)?.end();
    });
    beforeEach(async () => {
      time.set('2026-12-01T12:00:00Z');
      d = await createDevice(app);
      const item = await call(d, 'POST', '/v1/schedule-items', SAMPLE_ITEM);
      itemId = item.json<{ id: string }>().id;
      changed.length = 0;
    });

    function call(
      dev: TestDevice,
      method: 'GET' | 'POST' | 'DELETE',
      url: string,
      payload?: object,
    ) {
      return app.inject({ method, url, headers: dev.headers, ...(payload ? { payload } : {}) });
    }
    const list = async (dev = d) =>
      SkipsResponse.parse((await call(dev, 'GET', '/v1/skips')).json()).skips;
    const code = (res: { json: () => unknown }) => ErrorResponse.parse(res.json()).error.code;

    describe('POST, GET and DELETE /v1/skips', () => {
      it('adds a whole-day skip and a class skip, lists them, and is idempotent', async () => {
        const day = await call(d, 'POST', '/v1/skips', { date: '2026-12-03' });
        expect(day.statusCode).toBe(201);
        expect(day.json()).toEqual({ date: '2026-12-03', item_id: null });
        const cls = await call(d, 'POST', '/v1/skips', { date: '2026-12-02', item_id: itemId });
        expect(cls.statusCode).toBe(201);
        // The same skip again changes nothing; null item_id is the same as leaving it out.
        expect(
          (await call(d, 'POST', '/v1/skips', { date: '2026-12-03', item_id: null })).statusCode,
        ).toBe(200);
        expect(await list()).toEqual([
          { date: '2026-12-02', item_id: itemId },
          { date: '2026-12-03', item_id: null },
        ]);
        const rows = await pool.query('select 1 from skips where device_id = $1', [d.id]);
        expect(rows.rows).toHaveLength(2);
        expect(changed).toEqual([d.id, d.id, d.id]);
      });

      it('lists only skips from today (Toronto) on', async () => {
        await call(d, 'POST', '/v1/skips', { date: '2026-12-01' });
        await call(d, 'POST', '/v1/skips', { date: '2026-12-02' });
        time.set('2026-12-02T04:59:00Z'); // 23:59 on 12-01 in Toronto
        expect((await list()).map((s) => s.date)).toEqual(['2026-12-01', '2026-12-02']);
        time.set('2026-12-02T05:00:00Z'); // midnight in Toronto
        expect((await list()).map((s) => s.date)).toEqual(['2026-12-02']);
      });

      it('accepts today in Toronto when it is already tomorrow in UTC', async () => {
        time.set('2026-12-02T03:00:00Z'); // 22:00 on 12-01 in Toronto
        expect((await call(d, 'POST', '/v1/skips', { date: '2026-12-01' })).statusCode).toBe(201);
      });

      it('counts the one-year limit from the Toronto date, not the UTC one', async () => {
        time.set('2026-12-02T03:00:00Z'); // 22:00 on 12-01 in Toronto
        expect((await call(d, 'POST', '/v1/skips', { date: '2027-12-02' })).statusCode).toBe(400);
        expect((await call(d, 'POST', '/v1/skips', { date: '2027-12-01' })).statusCode).toBe(201);
      });

      it('accepts up to one year ahead and no further', async () => {
        expect((await call(d, 'POST', '/v1/skips', { date: '2027-12-01' })).statusCode).toBe(201);
        expect((await call(d, 'POST', '/v1/skips', { date: '2027-12-02' })).statusCode).toBe(400);
      });

      it.each([
        ['a past date', { date: '2026-11-30' }],
        ['a malformed date', { date: '2026-13-01' }],
        ['no date', { item_id: null }],
        ['a malformed item id', { date: '2026-12-02', item_id: '42' }],
        [
          'an unknown field',
          { date: '2026-12-02', device_id: '00000000-0000-4000-8000-000000000000' },
        ],
      ])('rejects %s with 400 and stores nothing', async (_, payload) => {
        const res = await call(d, 'POST', '/v1/skips', payload);
        expect(res.statusCode).toBe(400);
        expect(code(res)).toBe('invalid_request');
        expect(await list()).toEqual([]);
        expect(changed).toEqual([]);
      });

      it("answers 404 for another device's class or one that does not exist", async () => {
        const other = await createDevice(app);
        for (const id of [itemId, crypto.randomUUID()]) {
          const res = await call(other, 'POST', '/v1/skips', { date: '2026-12-02', item_id: id });
          expect(res.statusCode).toBe(404);
          expect(code(res)).toBe('not_found');
        }
        const rows = await pool.query('select 1 from skips where device_id = $1', [other.id]);
        expect(rows.rows).toEqual([]);
      });

      it('DELETE undoes exactly the named skip; a whole day and a class are different skips', async () => {
        await call(d, 'POST', '/v1/skips', { date: '2026-12-02' });
        await call(d, 'POST', '/v1/skips', { date: '2026-12-02', item_id: itemId });
        changed.length = 0;
        expect((await call(d, 'DELETE', '/v1/skips', { date: '2026-12-02' })).statusCode).toBe(204);
        expect(await list()).toEqual([{ date: '2026-12-02', item_id: itemId }]);
        const again = await call(d, 'DELETE', '/v1/skips', { date: '2026-12-02' });
        expect(again.statusCode).toBe(404);
        expect(changed).toEqual([d.id]);
      });

      it("DELETE cannot remove another device's skip", async () => {
        const other = await createDevice(app);
        await call(d, 'POST', '/v1/skips', { date: '2026-12-02', item_id: itemId });
        const res = await call(other, 'DELETE', '/v1/skips', {
          date: '2026-12-02',
          item_id: itemId,
        });
        expect(res.statusCode).toBe(404);
        expect(await list()).toHaveLength(1);
      });

      it('DELETE rejects a body without a date', async () => {
        expect((await call(d, 'DELETE', '/v1/skips', { item_id: itemId })).statusCode).toBe(400);
      });

      it('deleting the class deletes its skips', async () => {
        await call(d, 'POST', '/v1/skips', { date: '2026-12-02', item_id: itemId });
        await call(d, 'DELETE', `/v1/schedule-items/${itemId}`);
        expect(await list()).toEqual([]);
      });
    });

    describe('POST /v1/plans/:id/skip', () => {
      const setState = (id: string, state: string) =>
        pool.query('update commute_plans set state = $2 where id = $1', [id, state]);

      it("marks the commute SKIPPED; another device's plan is 404 and untouched", async () => {
        const planId = await insertPlan(pool, d.id, itemId, '2026-12-01');
        const other = await createDevice(app);
        for (const url of [
          `/v1/plans/${planId}/skip`,
          `/v1/plans/${crypto.randomUUID()}/skip`,
          '/v1/plans/42/skip',
        ]) {
          const res = await call(other, 'POST', url);
          expect(res.statusCode).toBe(404);
          expect(code(res)).toBe('not_found');
        }
        const state = await pool.query('select state from commute_plans where id = $1', [planId]);
        expect(state.rows).toEqual([{ state: 'NO_ROUTE' }]);
        expect(await list(other)).toEqual([]);

        const res = await call(d, 'POST', `/v1/plans/${planId}/skip`);
        expect(res.statusCode).toBe(200);
        // SAMPLE_ITEM is not on 2026-12-01, so the block is just the plan's own item.
        expect(SkipPlanResponse.parse(res.json())).toEqual({
          id: planId,
          state: 'SKIPPED',
          skips: [{ date: '2026-12-01', item_id: itemId }],
        });
        expect(
          (await pool.query('select state from commute_plans where id = $1', [planId])).rows,
        ).toEqual([{ state: 'SKIPPED' }]);
        expect(changed).toEqual([d.id]);
        // A second tap is harmless.
        expect((await call(d, 'POST', `/v1/plans/${planId}/skip`)).statusCode).toBe(200);
      });

      it.each(['LEAVE_SENT', 'DONE', 'EXPIRED'])(
        'answers 409 too_late for a commute in %s',
        async (state) => {
          const planId = await insertPlan(pool, d.id, itemId, '2026-12-01');
          await setState(planId, state);
          const res = await call(d, 'POST', `/v1/plans/${planId}/skip`);
          expect(res.statusCode).toBe(409);
          expect(code(res)).toBe('too_late');
          expect(await list()).toEqual([]);
          expect(changed).toEqual([]);
        },
      );

      it.each(['PLANNED', 'MONITORING', 'HEADS_UP_SENT', 'REPLANNED'])(
        'skips a commute in %s',
        async (state) => {
          const planId = await insertPlan(pool, d.id, itemId, '2026-12-01');
          await setState(planId, state);
          expect((await call(d, 'POST', `/v1/plans/${planId}/skip`)).statusCode).toBe(200);
        },
      );

      it('answers 409 for a commute on a past date (Toronto)', async () => {
        const planId = await insertPlan(pool, d.id, itemId, '2026-12-01');
        time.set('2026-12-02T05:00:00Z'); // midnight 12-02 in Toronto
        expect((await call(d, 'POST', `/v1/plans/${planId}/skip`)).statusCode).toBe(409);
      });
    });
  },
);
