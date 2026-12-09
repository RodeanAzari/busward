import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import { testClock } from '../api/testing.ts';
import { createExpoPush } from './expo-push.ts';
import { NOTIFICATION_KINDS } from '../db/schema.ts';
import { createNotifier, toExpoMessage, type Notification } from './notifier.ts';
import { fakePush, leaveNow, notifyDb, silent } from './testing.ts';

// Rules from CLAUDE.md §5.4 (idempotent, suppressed not sent, leave-now TTL and channels,
// replace-not-stack, lock-screen text) and §10.3 (a plan's alerts go only to its device).

// §5.3: "I missed it" is a button the monitor asks for (alert-text.ts offersMissed decides which
// pushes). The notifier adds the app's category exactly then, never from the kind or urgency.
describe('toExpoMessage: the "I missed it" category', () => {
  const ids = { id: 'device-1', planId: '7f1c2a9e-4b3d-4c5e-8f6a-1b2c3d4e5f60' };

  it('names the leave-now category when the button is asked for, keeping the plan id in data', () => {
    for (const kind of ['leave_now', 'update'] as const) {
      const m = toExpoMessage(leaveNow(ids, { kind }), 'ExponentPushToken[x]');
      expect(m.categoryId).toBe('leave_now');
      expect(m.data).toEqual({ plan_id: ids.planId });
    }
  });

  it.each(NOTIFICATION_KINDS)('names no category on %s without the button', (kind) => {
    // Time-sensitive too, so the category cannot be riding on the urgency flag.
    for (const timeSensitive of [true, false]) {
      const unset = leaveNow(ids, { kind, timeSensitive });
      delete unset.missedAction;
      for (const n of [unset, leaveNow(ids, { kind, timeSensitive, missedAction: false })]) {
        expect(toExpoMessage(n, 'ExponentPushToken[x]')).not.toHaveProperty('categoryId');
      }
    }
  });

  it('leave-now keeps its 120 s TTL and per-plan collapse slot', () => {
    const m = toExpoMessage(leaveNow(ids), 'ExponentPushToken[x]');
    expect([m.ttl, m.collapseId, m.tag]).toEqual([120, `plan-${ids.planId}`, `plan-${ids.planId}`]);
  });
});

// §5.4 channels: only "leave now" is time-sensitive on iOS; the last-bus warning shares the
// Android "Leave alerts" channel (leaveChannel) without it; everything else is a digest.
describe('toExpoMessage: channel and interruption level', () => {
  const ids = { id: 'device-1', planId: '7f1c2a9e-4b3d-4c5e-8f6a-1b2c3d4e5f60' };
  const to = 'ExponentPushToken[x]';
  const pick = (n: Notification) => {
    const m = toExpoMessage(n, to);
    return [m.channelId, m.interruptionLevel, m.ttl];
  };

  it('leave now: leave-alerts, time-sensitive', () => {
    expect(pick(leaveNow(ids))).toEqual(['leave-alerts', 'time-sensitive', 120]);
  });
  it('last-bus warning: leave-alerts, active, its own TTL', () => {
    const n = leaveNow(ids, {
      kind: 'return',
      sequence: 1,
      timeSensitive: false,
      leaveChannel: true,
      ttlSecs: 300,
    });
    expect(pick(n)).toEqual(['leave-alerts', 'active', 300]);
  });
  it('digest (trip home, heads-up): digests, active, 15 min', () => {
    expect(pick(leaveNow(ids, { kind: 'return', timeSensitive: false }))).toEqual([
      'digests',
      'active',
      900,
    ]);
    expect(
      pick(leaveNow(ids, { kind: 'return', timeSensitive: false, leaveChannel: false }))[0],
    ).toBe('digests');
  });
});

describe.skipIf(testDatabaseUrl === undefined)(
  'notifier send (Postgres)',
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

    describe('send', () => {
      it('sends "leave now" time-sensitive on the leave channel with a 120 s TTL, and logs it', async () => {
        const d = await device();
        const { push, notifier } = setup();
        expect(await notifier.send(leaveNow(d))).toBe('sent');
        expect(push.sent).toEqual([
          {
            to: d.token,
            title: 'Leave now',
            body: 'Route 2 in 5 min · backup 8:58 (4 min late)',
            data: { plan_id: d.planId },
            ttl: 120,
            priority: 'high',
            sound: 'default',
            channelId: 'leave-alerts',
            interruptionLevel: 'time-sensitive',
            collapseId: `plan-${d.planId}`,
            tag: `plan-${d.planId}`,
            categoryId: 'leave_now',
          },
        ]);
        expect(await logRow(d.planId)).toEqual({
          status: 'sent',
          error: null,
          ticket_id: 'ticket-0',
          sent_at: '2026-12-01 13:00:00+00',
        });
      });

      it('sends other kinds on the digest channel, not time-sensitive, replacing the same plan slot', async () => {
        const d = await device();
        const { push, notifier } = setup();
        await notifier.send(
          leaveNow(d, { kind: 'heads_up', timeSensitive: false, title: 'Leave in 10 min' }),
        );
        await notifier.send(leaveNow(d, { kind: 'update', timeSensitive: false, ttlSecs: 300 }));
        expect(
          push.sent.map((m) => [m.channelId, m.interruptionLevel, m.ttl, m.collapseId]),
        ).toEqual([
          ['digests', 'active', 900, `plan-${d.planId}`],
          ['digests', 'active', 300, `plan-${d.planId}`],
        ]);
        // A leave-now for the same plan shares the slot, so it replaces the heads-up.
        await notifier.send(leaveNow(d));
        expect(push.sent[2]?.collapseId).toBe(push.sent[0]?.collapseId);
      });

      it('adds nothing to the text or data the caller gave (lock-screen safety is the caller’s)', async () => {
        const d = await device();
        const { push, notifier } = setup();
        const withoutData: Notification = leaveNow(d);
        delete withoutData.data;
        await notifier.send(withoutData);
        expect(push.sent[0]).not.toHaveProperty('data');
        expect(push.sent[0]?.title).toBe('Leave now');
      });

      it('sends a repeated (plan, kind, sequence) only once', async () => {
        const d = await device();
        const { push, notifier } = setup();
        expect(await notifier.send(leaveNow(d))).toBe('sent');
        expect(await notifier.send(leaveNow(d))).toBe('duplicate');
        expect(push.sent).toHaveLength(1);
        // A new sequence is a new alert.
        expect(await notifier.send(leaveNow(d, { kind: 'update', sequence: 1 }))).toBe('sent');
        expect(push.sent).toHaveLength(2);
      });

      it('sends once when the same alert is sent concurrently (two workers, a retry)', async () => {
        const d = await device();
        const { push, notifier } = setup(fakePush({ delayMs: 20 }));
        const other = createNotifier({ pool, push: push.client, clock: time.clock, log: silent });
        const outcomes = await Promise.all(
          Array.from({ length: 8 }, (_, i) => (i % 2 ? notifier : other).send(leaveNow(d))),
        );
        expect(push.sent).toHaveLength(1);
        expect(outcomes.filter((o) => o === 'sent')).toHaveLength(1);
        expect(outcomes.filter((o) => o === 'duplicate')).toHaveLength(7);
      });

      it('logs a suppressed alert without sending it, and never sends that key later', async () => {
        const d = await device();
        const { push, notifier } = setup();
        expect(await notifier.send(leaveNow(d, { suppressed: 'quiet_hours' }))).toBe('suppressed');
        expect(push.sent).toHaveLength(0);
        expect(await logRow(d.planId)).toMatchObject({
          status: 'suppressed',
          error: 'quiet_hours',
          sent_at: null,
        });
        expect(await notifier.send(leaveNow(d))).toBe('duplicate');
        expect(push.sent).toHaveLength(0);
      });

      it('records no_token and sends nothing when the device has no push token', async () => {
        const d = await device(null);
        const { push, notifier } = setup();
        expect(await notifier.send(leaveNow(d))).toBe('failed');
        expect(push.sent).toHaveLength(0);
        expect(await logRow(d.planId)).toMatchObject({
          status: 'failed',
          error: 'no_token',
          sent_at: null,
        });
      });

      it('on a DeviceNotRegistered ticket marks it failed and clears that token', async () => {
        const d = await device();
        const bystander = await device();
        const push = fakePush();
        push.ticket(() => ({ status: 'error', error: 'DeviceNotRegistered' }));
        const { notifier } = setup(push);
        expect(await notifier.send(leaveNow(d))).toBe('failed');
        expect(await logRow(d.planId)).toMatchObject({
          status: 'failed',
          error: 'DeviceNotRegistered',
        });
        expect(await tokenOf(d.id)).toBeNull();
        expect(await tokenOf(bystander.id)).toBe(bystander.token);
      });

      it('on other ticket errors marks it failed and keeps the token', async () => {
        const d = await device();
        const push = fakePush();
        push.ticket(() => ({ status: 'error', error: 'MessageTooBig' }));
        expect(await setup(push).notifier.send(leaveNow(d))).toBe('failed');
        expect(await logRow(d.planId)).toMatchObject({ status: 'failed', error: 'MessageTooBig' });
        expect(await tokenOf(d.id)).toBe(d.token);
      });

      it.each([
        ['HTTP 500', () => new Response('{}', { status: 500 }), 'http_500'],
        ['malformed JSON', () => new Response('<html>', { status: 200 }), 'bad_response'],
      ])(
        'records an Expo %s as failed, without throwing, and does not resend',
        async (_, reply, code) => {
          const d = await device();
          let requests = 0;
          const push = createExpoPush({
            fetcher: () => {
              requests++;
              return Promise.resolve(reply());
            },
          });
          const notifier = createNotifier({ pool, push, clock: time.clock, log: silent });
          expect(await notifier.send(leaveNow(d))).toBe('failed');
          expect(await logRow(d.planId)).toMatchObject({
            status: 'failed',
            error: code,
            sent_at: null,
          });
          expect(await notifier.send(leaveNow(d))).toBe('duplicate');
          expect(requests).toBe(1);
        },
      );

      it('refuses a plan that belongs to another device, logging and sending nothing', async () => {
        const a = await device();
        const b = await device();
        const { push, notifier } = setup();
        await expect(notifier.send(leaveNow({ id: b.id, planId: a.planId }))).rejects.toThrow(
          /does not own/,
        );
        expect(push.sent).toHaveLength(0);
        expect(await logRow(a.planId)).toBeUndefined();
      });
    });
  },
);
