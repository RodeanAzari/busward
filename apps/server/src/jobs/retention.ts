// Nightly retention job (CLAUDE.md §9 "What we hold"; "Nightly job enforces every retention
// period above"). Each rule is one statement, so a failure part-way leaves the rest for the
// next night and nothing half-done.
//
// Periods are calendar days (and months) on the Toronto clock, so a DST change does not shift a
// cutoff by an hour. A row is removed once it is strictly older than its period; the job runs
// once a night, so a row is held at most one day past it.
//
// Rules for §9 rows with no Phase 1 table, built when their tables are:
// - Crowd reports: unlink from the device after 24 h (Phase 2, no table yet).
// - Trip history (F12): 12 months, user can clear (Phase 2).
// Ride mode location (trip_positions, founder decision 2026-12-07): the monitor deletes a
// commute's position when its trip ends, and any older than 24 h every tick; this job repeats
// the 24 h rule in case the monitor is not running.
// - Shared arrival links: expire when the trip ends (Phase 2).
// Rows handled elsewhere: push tokens reported invalid are cleared by the receipts check
// (notify/notifier.ts); home stops and settings go with their device (cascade); crash reports
// live with the provider; ad totals are aggregates with no device link.

import type pg from 'pg';
import { TRANSIT_TZ, transitDate, type Clock } from '@busward/shared';
import { clearEndedWalks } from '../engine/monitor-store.ts';

export const RETENTION = {
  /** Devices: "until deletion or 180 days inactive" (last_seen_at). Cascades to all its rows. */
  inactiveDeviceDays: 180,
  /** Schedule items: "items past their end date purged after 30 days". */
  endedScheduleItemDays: 30,
  /** Commute plans and notification log: 30 days. */
  commutePlanDays: 30,
  notificationLogDays: 30,
  /** Alert feedback: "12 months, unlinked from device after 30 days". */
  feedbackLinkedDays: 30,
  feedbackMonths: 12,
  /** Trip positions: "raw points deleted within 24 h" (by when the server received them). */
  tripPositionHours: 24,
} as const;

export interface RetentionResult {
  devicesDeleted: number;
  scheduleItemsDeleted: number;
  commutePlansDeleted: number;
  notificationsDeleted: number;
  feedbackUnlinked: number;
  feedbackDeleted: number;
  tripPositionsDeleted: number;
  /** Finished trips whose walk from the phone was cleared (F10). */
  positionWalksCleared: number;
}

/**
 * Delete trip positions received over 24 h ago, whatever their commute's state. In hours, not
 * calendar days: 24 h is the promise (§9), whatever the clock change. Returns the number deleted.
 */
export async function deleteOldPositions(pool: pg.Pool, now: Temporal.Instant): Promise<number> {
  const res = await pool.query('delete from trip_positions where received_at < $1', [
    now.subtract({ hours: RETENTION.tripPositionHours }).toString(),
  ]);
  return res.rowCount ?? 0;
}

export async function enforceRetention(pool: pg.Pool, clock: Clock): Promise<RetentionResult> {
  const now = clock().toZonedDateTimeISO(TRANSIT_TZ);
  const today = transitDate(now.toInstant());
  const instantBefore = (d: Temporal.DurationLike) => now.subtract(d).toInstant().toString();
  const dateBefore = (days: number) => today.subtract({ days }).toString();
  const run = async (sql: string, cutoff: string) =>
    (await pool.query(sql, [cutoff])).rowCount ?? 0;

  // Devices first: the cascade removes their settings, places, items, plans, log and
  // still-linked feedback, so the later rules have less to do.
  const devicesDeleted = await run(
    'delete from devices where last_seen_at < $1',
    instantBefore({ days: RETENTION.inactiveDeviceDays }),
  );
  // An item whose last date is today minus 30 days is kept; one day earlier is purged. Its
  // plans, their notification log and its skips cascade.
  const scheduleItemsDeleted = await run(
    'delete from schedule_items where last_date < $1',
    dateBefore(RETENTION.endedScheduleItemDays),
  );
  // By service date: the day the commute was for. notification_log rows cascade; feedback
  // keeps its row with plan_id set null (schema).
  const commutePlansDeleted = await run(
    'delete from commute_plans where service_date < $1',
    dateBefore(RETENTION.commutePlanDays),
  );
  const notificationsDeleted = await run(
    'delete from notification_log where created_at < $1',
    instantBefore({ days: RETENTION.notificationLogDays }),
  );
  // Unlinking clears plan_id too: the plan row names the device, so it is a link as well.
  const feedbackUnlinked = await run(
    `update feedback set device_id = null, plan_id = null
      where created_at < $1 and (device_id is not null or plan_id is not null)`,
    instantBefore({ days: RETENTION.feedbackLinkedDays }),
  );
  const feedbackDeleted = await run(
    'delete from feedback where created_at < $1',
    instantBefore({ months: RETENTION.feedbackMonths }),
  );
  const tripPositionsDeleted = await deleteOldPositions(pool, clock());
  // The monitor does this for recent trips; here for every plan still held.
  const positionWalksCleared = await clearEndedWalks(pool, clock(), RETENTION.commutePlanDays + 2);
  return {
    devicesDeleted,
    scheduleItemsDeleted,
    commutePlansDeleted,
    notificationsDeleted,
    feedbackUnlinked,
    feedbackDeleted,
    tripPositionsDeleted,
    positionWalksCleared,
  };
}
