// GET /v1/devices/me/export (CLAUDE.md §7.2, §9 "User control"): everything we hold for the
// authenticated device, as JSON. Every query is scoped by the device id from the token (§10.3).
// One read-only, repeatable-read transaction, so the tables agree with each other.

import type { FastifyInstance } from 'fastify';
import { DeviceExport } from '@busward/shared';
import { deviceIdOf } from './auth.ts';
import { inTransaction, type ApiDeps } from './deps.ts';
import { SCHEDULE_ITEM_COLUMNS } from './schedule-items.ts';
import { SETTINGS_COLUMNS, settingsResponse, type SettingsRow } from './settings.ts';

const iso = (d: Date) => Temporal.Instant.fromEpochMilliseconds(d.getTime()).toString();
const isoOrNull = (d: Date | null) => (d === null ? null : iso(d));

export function exportRoutes(app: FastifyInstance, deps: ApiDeps): void {
  app.get('/v1/devices/me/export', async (request) => {
    const deviceId = deviceIdOf(request);
    const exportedAt = deps.clock().toString();
    return inTransaction(deps.pool, async (client) => {
      await client.query('set transaction isolation level repeatable read, read only');
      const q = <R extends object>(sql: string) =>
        client.query<R>(sql, [deviceId]).then((r) => r.rows);

      // Never secret_hash.
      const [device] = await q<{
        id: string;
        platform: string;
        push_token: string | null;
        app_version: string;
        created_at: Date;
        last_seen_at: Date;
      }>(
        `select id, platform, push_token, app_version, created_at, last_seen_at
           from devices where id = $1`,
      );
      // Authentication just found this device; a concurrent delete is the only way here.
      if (device === undefined) throw new Error('authenticated device vanished during export');

      const [settings] = await q<SettingsRow>(
        `select ${SETTINGS_COLUMNS} from settings where device_id = $1`,
      );
      const places = await q(
        `select stop_id, walk_minutes, label from places where device_id = $1 order by position`,
      );
      const items = await q(
        `select ${SCHEDULE_ITEM_COLUMNS} from schedule_items where device_id = $1
          order by start_secs, id`,
      );
      // All skips, past ones included (GET /v1/skips shows only today on).
      const skips = await q(
        `select date::text as date, item_id from skips where device_id = $1
          order by date, item_id nulls first`,
      );
      const plans = await q<{
        id: string;
        service_date: string;
        item_id: string;
        kind: string;
        state: string;
        target_at: Date;
        leave_at: Date | null;
        plan: unknown;
        monitor: unknown;
        feed_version_id: number;
        updated_at: Date;
      }>(
        `select id, service_date::text as service_date, item_id, kind, state, target_at, leave_at,
                plan, monitor, feed_version_id, updated_at
           from commute_plans where device_id = $1 order by service_date, target_at, kind, id`,
      );
      const notifications = await q<{
        plan_id: string;
        kind: string;
        sequence: number;
        created_at: Date;
        sent_at: Date | null;
        status: string;
        ticket_id: string | null;
        error: string | null;
      }>(
        `select plan_id, kind, sequence, created_at, sent_at, status, ticket_id, error
           from notification_log where device_id = $1 order by created_at, plan_id, kind, sequence`,
      );
      const feedback = await q<{
        id: string;
        plan_id: string | null;
        verdict: string;
        created_at: Date;
      }>(
        `select id, plan_id, verdict, created_at from feedback where device_id = $1
          order by created_at, id`,
      );

      const positions = await q<{
        plan_id: string;
        lat: number;
        lon: number;
        accuracy_m: number;
        recorded_at: Date;
        received_at: Date;
      }>(
        `select plan_id, lat, lon, accuracy_m, recorded_at, received_at from trip_positions
          where device_id = $1 order by recorded_at, plan_id`,
      );

      return DeviceExport.parse({
        exported_at: exportedAt,
        device: {
          ...device,
          created_at: iso(device.created_at),
          last_seen_at: iso(device.last_seen_at),
        },
        settings: settingsResponse(settings),
        places,
        schedule_items: items,
        skips,
        commute_plans: plans.map((p) => ({
          ...p,
          target_at: iso(p.target_at),
          leave_at: isoOrNull(p.leave_at),
          updated_at: iso(p.updated_at),
        })),
        notification_log: notifications.map((n) => ({
          ...n,
          created_at: iso(n.created_at),
          sent_at: isoOrNull(n.sent_at),
        })),
        feedback: feedback.map((f) => ({ ...f, created_at: iso(f.created_at) })),
        trip_positions: positions.map((t) => ({
          ...t,
          recorded_at: iso(t.recorded_at),
          received_at: iso(t.received_at),
        })),
      });
    });
  });
}
