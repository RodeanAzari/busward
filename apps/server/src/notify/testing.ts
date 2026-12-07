// Helpers for the notifier tests. Not imported by production code.

import type pg from 'pg';
import { insertPlan } from '../api/testing.ts';
import type { ExpoMessage, ExpoPushClient, PushReceipt, PushTicket } from './expo-push.ts';
import type { Notification } from './notifier.ts';

export const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };

/** A push client that records what it was asked to send and answers from a script. */
export function fakePush(opts: { delayMs?: number } = {}) {
  const sent: ExpoMessage[] = [];
  let nextTicket: (m: ExpoMessage) => PushTicket = (m) => ({
    status: 'ok',
    id: `ticket-${String(sent.indexOf(m))}`,
  });
  let receipts = new Map<string, PushReceipt>();
  let receiptsError: Error | null = null;
  const receiptRequests: string[][] = [];
  const client: ExpoPushClient = {
    async send(messages) {
      if (opts.delayMs !== undefined) await new Promise((r) => setTimeout(r, opts.delayMs));
      sent.push(...messages);
      return messages.map((m) => nextTicket(m));
    },
    getReceipts(ids) {
      receiptRequests.push([...ids]);
      if (receiptsError !== null) return Promise.reject(receiptsError);
      return Promise.resolve(new Map([...receipts].filter(([id]) => ids.includes(id))));
    },
  };
  return {
    client,
    sent,
    receiptRequests,
    ticket(f: (m: ExpoMessage) => PushTicket) {
      nextTicket = f;
    },
    receipts(r: Record<string, PushReceipt>) {
      receipts = new Map(Object.entries(r));
    },
    failReceipts(err: Error | null) {
      receiptsError = err;
    },
  };
}

/** A "leave now" for the device's plan; override any field. */
export const leaveNow = (
  d: { id: string; planId: string },
  over: Partial<Notification> = {},
): Notification => ({
  planId: d.planId,
  deviceId: d.id,
  kind: 'leave_now',
  sequence: 0,
  title: 'Leave now',
  body: 'Route 2 in 5 min · backup 8:58 (4 min late)',
  data: { plan_id: d.planId },
  timeSensitive: true,
  missedAction: true,
  ...over,
});

interface LogRow {
  status: string;
  error: string | null;
  ticket_id: string | null;
  sent_at: string | null;
}

let tokenN = 0;

/** Database helpers bound to a test pool. */
export function notifyDb(pool: pg.Pool) {
  return {
    /** A device (with a push token unless null is given), one schedule item and one plan. */
    async device(token: string | null = `ExponentPushToken[t${String(tokenN++)}]`) {
      const id = crypto.randomUUID();
      await pool.query(
        `insert into devices (id, secret_hash, platform, push_token, app_version, created_at,
                              last_seen_at)
         values ($1, 'x', 'ios', $2, '1.0.0', now(), now())`,
        [id, token],
      );
      const item = crypto.randomUUID();
      await pool.query(
        `insert into schedule_items (id, device_id, label, building_code, weekdays, start_secs,
           end_secs, first_date, last_date, exdates, kind)
         values ($1, $2, 'Class', 'MC', '{1}', 34200, 37200, '2026-12-01', '2027-04-01', '{}',
                 'class')`,
        [item, id],
      );
      const planId = await insertPlan(pool, id, item);
      return { id, planId, token };
    },
    async logRow(planId: string, kind = 'leave_now', sequence = 0): Promise<LogRow | undefined> {
      const result = await pool.query<LogRow>(
        `select status, error, ticket_id, sent_at::text as sent_at from notification_log
          where plan_id = $1 and kind = $2 and sequence = $3`,
        [planId, kind, sequence],
      );
      return result.rows[0];
    },
    async tokenOf(id: string): Promise<string | null | undefined> {
      const result = await pool.query<{ push_token: string | null }>(
        'select push_token from devices where id = $1',
        [id],
      );
      return result.rows[0]?.push_token;
    },
  };
}
