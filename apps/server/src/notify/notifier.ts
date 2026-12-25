import type pg from 'pg';
import { TRANSIT_TZ, type Clock } from '@busward/shared';
import type { NOTIFICATION_KINDS } from '../db/schema.ts';
import type { ExpoMessage, ExpoPushClient } from './expo-push.ts';

// The sending side of CLAUDE.md §5.4. The monitor decides what to send and formats the text;
// this module makes each send happen at most once, on the right channel, and records it.
// Logs carry IDs, kinds, statuses and counts only: never tokens or notification text (§10.4).

export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export interface Notification {
  planId: string;
  deviceId: string;
  kind: NotificationKind;
  /** Distinguishes repeats of one kind for a plan (e.g. the 1st, 2nd update). */
  sequence: number;
  /** Lock-screen-safe text, formatted by the caller (§5.4: no course names unless allowed). */
  title: string;
  body: string;
  data?: Record<string, unknown>;
  /** "Leave now": time-sensitive on iOS, the high-importance channel on Android. */
  timeSensitive: boolean;
  /**
   * The Android "Leave alerts" channel without iOS time-sensitive: the last-bus warning, which
   * is a leave alert but not "leave now" (§5.4; DECISIONS 2026-12-08).
   */
  leaveChannel?: boolean;
  /** Show the app's "I missed it" button (§5.3); the monitor decides (alert-text.ts offersMissed). */
  missedAction?: boolean;
  ttlSecs?: number;
  /** Set by the caller when the alert must not go out; it is logged and not sent. */
  suppressed?: 'quiet_hours' | 'cap';
}

export type SendOutcome = 'sent' | 'duplicate' | 'suppressed' | 'failed';

/** Android channels; the app must create both before the first push (§5.4, §12.3). */
export const LEAVE_CHANNEL = 'leave-alerts';
export const DIGEST_CHANNEL = 'digests';
/** §5.4: a delayed "leave now" is dropped, not delivered late. */
export const LEAVE_NOW_TTL_SECS = 120;
/** Other alerts are about one commute; delivering one later than this would mislead. */
export const DEFAULT_TTL_SECS = 15 * 60;
/**
 * §5.3: the category of pushes with the app's "I missed it" button (`missedAction`). Must match
 * the category the app registers (apps/mobile/src/notifications/missed-action.ts).
 */
export const LEAVE_NOW_CATEGORY = 'leave_now';
/** Expo: check receipts about 15 minutes after sending; they are kept for 24 hours. */
export const RECEIPT_DELAY_MINUTES = 15;
export const RECEIPT_RETENTION_HOURS = 24;
const RECEIPT_BATCH = 1000;

export interface NotifierLog {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface NotifierDeps {
  pool: pg.Pool;
  push: ExpoPushClient;
  clock: Clock;
  log: NotifierLog;
}

export interface ReceiptSummary {
  checked: number;
  ok: number;
  error: number;
  /** Tickets with no receipt after Expo's 24 h retention, marked error 'no_receipt'. */
  expired: number;
  tokensCleared: number;
}

export interface Notifier {
  send(n: Notification): Promise<SendOutcome>;
  /** Pushes that reached Expo for this device on this Toronto date, for the 12/day cap. */
  pushesSentToday(deviceId: string, date: Temporal.PlainDate): Promise<number>;
  checkReceipts(): Promise<ReceiptSummary>;
}

/** What goes to Expo: only the caller's text and data, plus delivery settings. */
export function toExpoMessage(n: Notification, token: string): ExpoMessage {
  const collapse = `plan-${n.planId}`;
  return {
    to: token,
    title: n.title,
    body: n.body,
    ...(n.data === undefined ? {} : { data: n.data }),
    ttl: n.ttlSecs ?? (n.timeSensitive ? LEAVE_NOW_TTL_SECS : DEFAULT_TTL_SECS),
    priority: 'high',
    sound: 'default',
    channelId: n.timeSensitive || n.leaveChannel === true ? LEAVE_CHANNEL : DIGEST_CHANNEL,
    interruptionLevel: n.timeSensitive ? 'time-sensitive' : 'active',
    // §5.4 "replace, don't stack": one slot per plan on both platforms.
    collapseId: collapse,
    tag: collapse,
    ...(n.missedAction === true ? { categoryId: LEAVE_NOW_CATEGORY } : {}),
  };
}

export function createNotifier(deps: NotifierDeps): Notifier {
  const { pool, push, clock, log } = deps;
  const now = () => clock().toString();

  const finish = (n: Notification, status: string, fields: { error?: string; ticketId?: string }) =>
    pool.query(
      `update notification_log
          set status = $4, error = $5, ticket_id = $6,
              sent_at = case when $4 = 'sent' then $7::timestamptz else sent_at end
        where plan_id = $1 and kind = $2 and sequence = $3`,
      [n.planId, n.kind, n.sequence, status, fields.error ?? null, fields.ticketId ?? null, now()],
    );

  return {
    async send(n) {
      const ids = { planId: n.planId, deviceId: n.deviceId, kind: n.kind, sequence: n.sequence };
      // §5.4: insert before send; a duplicate key means another attempt owns this alert.
      // Selecting from commute_plans refuses a plan that is not this device's (§10.3).
      const inserted = await pool.query(
        `insert into notification_log (plan_id, kind, sequence, device_id, created_at, status)
         select id, $2, $3, device_id, $5, $6 from commute_plans where id = $1 and device_id = $4
         on conflict do nothing`,
        [n.planId, n.kind, n.sequence, n.deviceId, now(), n.suppressed ? 'suppressed' : 'pending'],
      );
      if (inserted.rowCount === 0) {
        const owned = await pool.query(
          'select 1 from commute_plans where id = $1 and device_id = $2',
          [n.planId, n.deviceId],
        );
        if (owned.rowCount === 0)
          throw new Error('notification for a plan this device does not own');
        log.info(ids, 'notification already logged; not sending');
        return 'duplicate';
      }
      if (n.suppressed !== undefined) {
        await finish(n, 'suppressed', { error: n.suppressed });
        log.info({ ...ids, reason: n.suppressed }, 'notification suppressed');
        return 'suppressed';
      }

      const device = await pool.query<{ push_token: string | null }>(
        'select push_token from devices where id = $1',
        [n.deviceId],
      );
      const token = device.rows[0]?.push_token ?? null;
      if (token === null) {
        await finish(n, 'failed', { error: 'no_token' });
        log.info(ids, 'notification not sent: device has no push token');
        return 'failed';
      }

      let ticket;
      try {
        [ticket] = await push.send([toExpoMessage(n, token)]);
      } catch (err) {
        await finish(n, 'failed', { error: 'exception' });
        throw err;
      }
      if (ticket === undefined) throw new Error('push client returned no ticket');
      if (ticket.status === 'ok') {
        await finish(n, 'sent', { ticketId: ticket.id });
        log.info(ids, 'notification sent');
        return 'sent';
      }
      await finish(n, 'failed', { error: ticket.error });
      if (ticket.error === 'DeviceNotRegistered') {
        // Only this exact token: the app may have registered a new one meanwhile.
        await pool.query('update devices set push_token = null where id = $1 and push_token = $2', [
          n.deviceId,
          token,
        ]);
      }
      log.warn({ ...ids, error: ticket.error }, 'notification refused by Expo');
      return 'failed';
    },

    async pushesSentToday(deviceId, date) {
      const start = date.toZonedDateTime({ timeZone: TRANSIT_TZ }).toInstant();
      const end = date.add({ days: 1 }).toZonedDateTime({ timeZone: TRANSIT_TZ }).toInstant();
      const result = await pool.query<{ n: number }>(
        `select count(*)::int as n from notification_log
          where device_id = $1 and status in ('sent', 'ok', 'error')
            and sent_at >= $2 and sent_at < $3`,
        [deviceId, start.toString(), end.toString()],
      );
      return result.rows[0]?.n ?? 0;
    },

    async checkReceipts() {
      const at = clock();
      const summary: ReceiptSummary = { checked: 0, ok: 0, error: 0, expired: 0, tokensCleared: 0 };
      const expired = await pool.query(
        `update notification_log set status = 'error', error = 'no_receipt'
          where status = 'sent' and sent_at < $1`,
        [at.subtract({ hours: RECEIPT_RETENTION_HOURS }).toString()],
      );
      summary.expired = expired.rowCount ?? 0;

      const due = await pool.query<{
        plan_id: string;
        kind: string;
        sequence: number;
        ticket_id: string;
        device_id: string;
      }>(
        `select plan_id, kind, sequence, ticket_id, device_id from notification_log
          where status = 'sent' and ticket_id is not null and sent_at <= $1
          order by sent_at limit ${String(RECEIPT_BATCH)}`,
        [at.subtract({ minutes: RECEIPT_DELAY_MINUTES }).toString()],
      );
      if (due.rows.length > 0) {
        const receipts = await push.getReceipts(due.rows.map((r) => r.ticket_id));
        for (const row of due.rows) {
          const receipt = receipts.get(row.ticket_id);
          if (receipt === undefined) continue; // not ready yet; retried next run
          summary.checked++;
          if (receipt.status === 'ok') summary.ok++;
          else summary.error++;
          await pool.query(
            `update notification_log set status = $4, error = $5
              where plan_id = $1 and kind = $2 and sequence = $3`,
            [
              row.plan_id,
              row.kind,
              row.sequence,
              receipt.status,
              receipt.status === 'error' ? receipt.error : null,
            ],
          );
          if (receipt.status === 'ok') {
            // Q20 (founder 2026-12-03): a delivered alert counts as activity, so a zero-touch
            // student who never reopens the app is not purged after 180 days (§9). An
            // uninstalled app stops receiving, so its clock still runs out.
            await pool.query(
              'update devices set last_seen_at = greatest(last_seen_at, $2) where id = $1',
              [row.device_id, at.toString()],
            );
            continue;
          }
          if (receipt.error === 'DeviceNotRegistered') {
            // §5.4: remove tokens reported unregistered.
            const cleared = await pool.query(
              'update devices set push_token = null where id = $1 and push_token is not null',
              [row.device_id],
            );
            summary.tokensCleared += cleared.rowCount ?? 0;
          }
        }
      }
      if (summary.checked + summary.expired > 0) log.info({ ...summary }, 'push receipts checked');
      return summary;
    },
  };
}
