import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import { testClock } from '../api/testing.ts';
import { createNotifier, type Notification, type Notifier } from './notifier.ts';
import { fakePush, leaveNow, notifyDb, silent } from './testing.ts';

// CLAUDE.md §5.4: check push receipts and remove unregistered tokens; at most 12 pushes per
// user per day, counted on the Toronto date.

describe.skipIf(testDatabaseUrl === undefined)(
  'notifier receipts and daily count (Postgres)',
  { timeout: 30_000 },
  () => {
    let pool: pg.Pool;
    let db: ReturnType<typeof notifyDb>;
    const time = testClock('2026-12-01T13:00:00Z');
    beforeAll(async () => {
      pool = await freshTestPool();
      db = notifyDb(pool);
    });
    afterAll(async () => {
      await (pool as pg.Pool | undefined)?.end();
    });
    const device = (token?: string | null) => db.device(token);
    const logRow = (planId: string, kind?: string, sequence?: number) =>
      db.logRow(planId, kind, sequence);
    const tokenOf = (id: string) => db.tokenOf(id);

    function setup(push = fakePush()) {
      return {
        push,
        notifier: createNotifier({ pool, push: push.client, clock: time.clock, log: silent }),
      };
    }

    describe('pushesSentToday', () => {
      it('counts pushes that reached Expo on the Toronto date, for this device only', async () => {
        const d = await device();
        const other = await device();
        const { notifier } = setup();
        const at = async (iso: string, n: Notification) => {
          time.set(iso);
          await notifier.send(n);
        };
        // 2026-12-01 Toronto runs from 05:00Z to 05:00Z the next day (EST).
        await at('2026-12-01T04:59:59Z', leaveNow(d, { sequence: 1 })); // Nov 30 locally
        await at('2026-12-01T05:00:00Z', leaveNow(d, { sequence: 2 }));
        await at('2026-12-01T13:00:00Z', leaveNow(d, { sequence: 3 }));
        await at('2026-12-01T14:00:00Z', leaveNow(d, { sequence: 4, suppressed: 'cap' }));
        await at('2026-12-02T04:59:59Z', leaveNow(d, { sequence: 5 }));
        await at('2026-12-02T05:00:00Z', leaveNow(d, { sequence: 6 })); // Dec 2 locally
        await at('2026-12-01T15:00:00Z', leaveNow(other));
        // Receipt outcomes still count: the push went out.
        await pool.query(
          `update notification_log set status = 'error' where plan_id = $1 and sequence = 3`,
          [d.planId],
        );
        await pool.query(
          `update notification_log set status = 'ok' where plan_id = $1 and sequence = 5`,
          [d.planId],
        );
        const day = Temporal.PlainDate.from('2026-12-01');
        expect(await notifier.pushesSentToday(d.id, day)).toBe(3);
        expect(await notifier.pushesSentToday(d.id, Temporal.PlainDate.from('2026-11-30'))).toBe(1);
        expect(await notifier.pushesSentToday(other.id, day)).toBe(1);
        time.set('2026-12-01T13:00:00Z');
      });
    });

    describe('checkReceipts', () => {
      async function sentAt(
        notifier: Notifier,
        d: { id: string; planId: string },
        iso: string,
        sequence: number,
      ) {
        time.set(iso);
        expect(await notifier.send(leaveNow(d, { sequence }))).toBe('sent');
        return (await logRow(d.planId, 'leave_now', sequence))?.ticket_id ?? '';
      }

      it('settles receipts older than 15 minutes, clears unregistered tokens, and leaves the rest', async () => {
        await pool.query(`update notification_log set status = 'ok' where status = 'sent'`);
        const good = await device();
        const gone = await device();
        const pendingReceipt = await device();
        const push = fakePush();
        let n = 100;
        push.ticket(() => ({ status: 'ok', id: `r${String(n++)}` }));
        const { notifier } = setup(push);
        const okTicket = await sentAt(notifier, good, '2026-12-01T12:00:00Z', 1);
        const goneTicket = await sentAt(notifier, gone, '2026-12-01T12:10:00Z', 1);
        const notReady = await sentAt(notifier, pendingReceipt, '2026-12-01T12:20:00Z', 1);
        const tooNew = await sentAt(notifier, good, '2026-12-01T12:50:00Z', 2);
        push.receipts({
          [okTicket]: { status: 'ok' },
          [goneTicket]: { status: 'error', error: 'DeviceNotRegistered' },
          [tooNew]: { status: 'ok' },
        });

        time.set('2026-12-01T13:00:00Z');
        expect(await notifier.checkReceipts()).toEqual({
          checked: 2,
          ok: 1,
          error: 1,
          expired: 0,
          tokensCleared: 1,
        });
        expect(push.receiptRequests).toEqual([[okTicket, goneTicket, notReady]]);
        expect(await logRow(good.planId, 'leave_now', 1)).toMatchObject({ status: 'ok' });
        expect(await logRow(gone.planId, 'leave_now', 1)).toMatchObject({
          status: 'error',
          error: 'DeviceNotRegistered',
        });
        expect(await logRow(pendingReceipt.planId, 'leave_now', 1)).toMatchObject({
          status: 'sent',
        });
        expect(await logRow(good.planId, 'leave_now', 2)).toMatchObject({ status: 'sent' });
        expect(await tokenOf(gone.id)).toBeNull();
        expect(await tokenOf(good.id)).toBe(good.token);
        expect(await tokenOf(pendingReceipt.id)).toBe(pendingReceipt.token);

        // Expo keeps receipts 24 h; one that never came is closed out, not asked for forever.
        time.set('2026-12-02T12:30:00Z');
        push.receipts({});
        const later = await notifier.checkReceipts();
        expect(later.expired).toBe(1);
        expect(await logRow(pendingReceipt.planId, 'leave_now', 1)).toMatchObject({
          status: 'error',
          error: 'no_receipt',
        });
        time.set('2026-12-01T13:00:00Z');
      });

      it('a delivered alert counts as device activity; a failed one does not (Q20)', async () => {
        await pool.query(`update notification_log set status = 'ok' where status = 'sent'`);
        const delivered = await device();
        const refused = await device();
        const recent = await device();
        const seenAt = (id: string, iso: string) =>
          pool.query('update devices set last_seen_at = $2 where id = $1', [id, iso]);
        const lastSeen = async (id: string) =>
          (
            await pool.query<{ ms: string }>(
              `select (extract(epoch from last_seen_at) * 1000)::bigint::text as ms
                 from devices where id = $1`,
              [id],
            )
          ).rows[0]?.ms;
        const ms = (iso: string) => String(Temporal.Instant.from(iso).epochMilliseconds);
        const push = fakePush();
        let n = 500;
        push.ticket(() => ({ status: 'ok', id: `act${String(n++)}` }));
        const { notifier } = setup(push);
        const t1 = await sentAt(notifier, delivered, '2026-12-01T12:00:00Z', 1);
        const t2 = await sentAt(notifier, refused, '2026-12-01T12:00:00Z', 1);
        const t3 = await sentAt(notifier, recent, '2026-12-01T12:00:00Z', 1);
        await seenAt(delivered.id, '2026-06-01T00:00:00Z');
        await seenAt(refused.id, '2026-06-01T00:00:00Z');
        // Seen after the receipt check time: never moved backwards.
        await seenAt(recent.id, '2026-12-05T00:00:00Z');
        push.receipts({
          [t1]: { status: 'ok' },
          [t2]: { status: 'error', error: 'MessageRateExceeded' },
          [t3]: { status: 'ok' },
        });
        time.set('2026-12-01T13:00:00Z');
        await notifier.checkReceipts();
        expect(await lastSeen(delivered.id)).toBe(ms('2026-12-01T13:00:00Z'));
        expect(await lastSeen(refused.id)).toBe(ms('2026-06-01T00:00:00Z'));
        expect(await lastSeen(recent.id)).toBe(ms('2026-12-05T00:00:00Z'));
      });

      it('a failed receipts request throws and changes nothing, so the next run retries', async () => {
        await pool.query(`update notification_log set status = 'ok' where status = 'sent'`);
        const d = await device();
        const push = fakePush();
        push.ticket(() => ({ status: 'ok', id: 'retry-me' }));
        const { notifier } = setup(push);
        await sentAt(notifier, d, '2026-12-01T12:00:00Z', 1);
        time.set('2026-12-01T13:00:00Z');
        push.failReceipts(new Error('Expo down'));
        await expect(notifier.checkReceipts()).rejects.toThrow('Expo down');
        expect(await logRow(d.planId, 'leave_now', 1)).toMatchObject({ status: 'sent' });
        push.failReceipts(null);
        push.receipts({ 'retry-me': { status: 'ok' } });
        expect((await notifier.checkReceipts()).ok).toBe(1);
      });
    });
  },
);
