// Every Phase 1 row of the CLAUDE.md §9 "What we hold" table, tested on both sides of its
// boundary. The clock is 2026-11-25 09:00 in Toronto (EST). Periods count calendar days on the
// Toronto clock, and 30 and 180 days back both cross the 2026-11-01 DST change, so in UTC the
// cutoffs sit an hour earlier than a plain 24 h multiple would put them:
//   30 days    → 2026-10-26 09:00 EDT = 2026-10-26T13:00:00Z
//   180 days   → 2026-05-29 09:00 EDT = 2026-05-29T13:00:00Z
//   12 months  → 2025-11-25 09:00 EST = 2025-11-25T14:00:00Z
//   dates: today minus 30 days = 2026-10-26 (kept); 2026-10-25 is purged.

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { insertPlan, loadFixtureFeed } from '../api/testing.ts';
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import { enforceRetention } from './retention.ts';

const NOW = Temporal.Instant.from('2026-11-25T14:00:00Z');
const clock = () => NOW;
const RECENT = '2026-11-25T13:00:00Z';

const CUT_30D = '2026-10-26T13:00:00Z';
const CUT_180D = '2026-05-29T13:00:00Z';
const CUT_12M = '2025-11-25T14:00:00Z';
const JUST_BEFORE = (iso: string) =>
  Temporal.Instant.from(iso).subtract({ milliseconds: 1 }).toString();

describe.skipIf(testDatabaseUrl === undefined)(
  'retention job (Postgres)',
  { timeout: 30_000 },
  () => {
    let pool: pg.Pool;

    async function device(lastSeen = RECENT): Promise<string> {
      const id = crypto.randomUUID();
      await pool.query(
        `with d as (
         insert into devices (id, secret_hash, platform, app_version, created_at, last_seen_at)
         values ($1, 'x', 'ios', '1.0.0', '2025-01-01T00:00:00Z', $2) returning id
       )
       insert into settings (device_id) select id from d`,
        [id, lastSeen],
      );
      await pool.query(
        `insert into places (device_id, position, stop_id, walk_minutes) values ($1, 0, 'S', 4)`,
        [id],
      );
      return id;
    }

    async function item(deviceId: string, lastDate = '2027-04-07'): Promise<string> {
      const id = crypto.randomUUID();
      await pool.query(
        `insert into schedule_items (id, device_id, label, building_code, weekdays, start_secs,
         end_secs, first_date, last_date, exdates, kind)
       values ($1, $2, 'Class', 'MC', '{1}', 34200, 37200, '2025-09-01', $3, '{}', 'class')`,
        [id, deviceId, lastDate],
      );
      return id;
    }

    async function log(planId: string, deviceId: string, createdAt: string, sequence = 0) {
      await pool.query(
        `insert into notification_log (plan_id, kind, sequence, device_id, created_at, status)
       values ($1, 'heads_up', $4, $2, $3, 'sent')`,
        [planId, deviceId, createdAt, sequence],
      );
    }

    async function feedback(deviceId: string, planId: string | null, createdAt: string) {
      const id = crypto.randomUUID();
      await pool.query(
        `insert into feedback (id, device_id, plan_id, verdict, created_at)
       values ($1, $2, $3, 'right', $4)`,
        [id, deviceId, planId, createdAt],
      );
      return id;
    }

    const exists = async (sql: string, params: unknown[]) =>
      (await pool.query(sql, params)).rows.length > 0;
    const feedbackRow = async (id: string) =>
      (
        await pool.query<{ device_id: string | null; plan_id: string | null }>(
          'select device_id, plan_id from feedback where id = $1',
          [id],
        )
      ).rows[0];

    beforeAll(async () => {
      pool = await freshTestPool();
      await loadFixtureFeed(pool);
    });
    afterAll(async () => {
      await (pool as pg.Pool | undefined)?.end();
    });

    // Each test seeds its own rows on fresh ids; rows from earlier tests are already past their
    // cutoffs or recent, so a rerun of the job touches only what the test seeded.

    it('devices: deleted when inactive more than 180 days, with everything they own', async () => {
      const gone = await device(JUST_BEFORE(CUT_180D));
      const goneItem = await item(gone);
      const gonePlan = await insertPlan(pool, gone, goneItem, '2026-11-20');
      await log(gonePlan, gone, RECENT);
      await feedback(gone, gonePlan, RECENT);
      const kept = await device(CUT_180D);

      const result = await enforceRetention(pool, clock);
      expect(result.devicesDeleted).toBe(1);
      expect(await exists('select 1 from devices where id = $1', [gone])).toBe(false);
      for (const table of [
        'settings',
        'places',
        'schedule_items',
        'commute_plans',
        'notification_log',
        'feedback',
      ]) {
        expect(await exists(`select 1 from ${table} where device_id = $1`, [gone]), table).toBe(
          false,
        );
      }
      expect(await exists('select 1 from devices where id = $1', [kept])).toBe(true);
      expect(await exists('select 1 from settings where device_id = $1', [kept])).toBe(true);
    });

    it('devices: activity, not age, decides (an old device seen recently is kept)', async () => {
      const d = await device(RECENT); // created 2025-01-01, long before the cutoff
      await enforceRetention(pool, clock);
      expect(await exists('select 1 from devices where id = $1', [d])).toBe(true);
    });

    it('schedule items: purged 30 days after their last date, with their plans and skips', async () => {
      const d = await device();
      const ended = await item(d, '2026-10-25');
      const endedPlan = await insertPlan(pool, d, ended, '2026-11-20');
      await pool.query(
        `insert into skips (device_id, date, item_id, created_at) values ($1, '2026-12-01', $2, $3)`,
        [d, ended, RECENT],
      );
      const boundary = await item(d, '2026-10-26');
      const current = await item(d);

      const result = await enforceRetention(pool, clock);
      expect(result.scheduleItemsDeleted).toBe(1);
      expect(await exists('select 1 from schedule_items where id = $1', [ended])).toBe(false);
      expect(await exists('select 1 from commute_plans where id = $1', [endedPlan])).toBe(false);
      expect(await exists('select 1 from skips where item_id = $1', [ended])).toBe(false);
      for (const id of [boundary, current]) {
        expect(await exists('select 1 from schedule_items where id = $1', [id])).toBe(true);
      }
    });

    it('commute plans: purged 30 days after their service date, with their notification log', async () => {
      const d = await device();
      const i = await item(d);
      const old = await insertPlan(pool, d, i, '2026-10-25');
      await log(old, d, RECENT); // even a recent row goes with its plan
      const boundary = await insertPlan(pool, d, i, '2026-10-26');
      const fb = await feedback(d, old, RECENT);

      const result = await enforceRetention(pool, clock);
      expect(result.commutePlansDeleted).toBe(1);
      expect(await exists('select 1 from commute_plans where id = $1', [old])).toBe(false);
      expect(await exists('select 1 from notification_log where plan_id = $1', [old])).toBe(false);
      expect(await exists('select 1 from commute_plans where id = $1', [boundary])).toBe(true);
      // Feedback outlives its plan (12 months vs 30 days); it loses the plan, not its row.
      expect(await feedbackRow(fb)).toEqual({ device_id: d, plan_id: null });
    });

    it('notification log: rows older than 30 days are deleted', async () => {
      const d = await device();
      const plan = await insertPlan(pool, d, await item(d), '2026-11-20');
      await log(plan, d, JUST_BEFORE(CUT_30D), 0);
      await log(plan, d, CUT_30D, 1);

      const result = await enforceRetention(pool, clock);
      expect(result.notificationsDeleted).toBe(1);
      const left = await pool.query<{ sequence: number }>(
        'select sequence from notification_log where plan_id = $1',
        [plan],
      );
      expect(left.rows).toEqual([{ sequence: 1 }]);
    });

    it('feedback: unlinked from the device and its plan after 30 days', async () => {
      const d = await device();
      const plan = await insertPlan(pool, d, await item(d), '2026-11-20');
      const old = await feedback(d, plan, JUST_BEFORE(CUT_30D));
      const boundary = await feedback(d, null, CUT_30D);

      const result = await enforceRetention(pool, clock);
      expect(result.feedbackUnlinked).toBe(1);
      expect(await feedbackRow(old)).toEqual({ device_id: null, plan_id: null });
      expect(await feedbackRow(boundary)).toEqual({ device_id: d, plan_id: null });

      // Unlinked means anonymous: deleting the device no longer reaches it.
      await pool.query('delete from devices where id = $1', [d]);
      expect(await feedbackRow(old)).toEqual({ device_id: null, plan_id: null });
      expect(await feedbackRow(boundary)).toBeUndefined();
    });

    it('feedback: deleted after 12 months, linked or not', async () => {
      const d = await device();
      const expiredLinked = await feedback(d, null, JUST_BEFORE(CUT_12M));
      const expiredAnon = await feedback(d, null, JUST_BEFORE(CUT_12M));
      await pool.query('update feedback set device_id = null where id = $1', [expiredAnon]);
      const boundary = await feedback(d, null, CUT_12M);

      const result = await enforceRetention(pool, clock);
      expect(result.feedbackDeleted).toBe(2);
      expect(await feedbackRow(expiredLinked)).toBeUndefined();
      expect(await feedbackRow(expiredAnon)).toBeUndefined();
      expect(await feedbackRow(boundary)).toEqual({ device_id: null, plan_id: null });
    });

    it('trip positions: deleted once received more than 24 h ago (hours, not calendar days)', async () => {
      const d = await device();
      const i = await item(d);
      const position = async (receivedAt: string, serviceDate: string) => {
        const plan = await insertPlan(pool, d, i, serviceDate);
        await pool.query(
          `insert into trip_positions (plan_id, device_id, lat, lon, accuracy_m, recorded_at,
                                       received_at)
           values ($1, $2, 43, -81.3, 10, $3, $3)`,
          [plan, d, receivedAt],
        );
        return plan;
      };
      // 24 h before 2026-11-25T14:00Z, with no clock change in between.
      const old = await position('2026-11-24T13:59:59.999Z', '2026-11-23');
      const boundary = await position('2026-11-24T14:00:00Z', '2026-11-24');

      const result = await enforceRetention(pool, clock);
      expect(result.tripPositionsDeleted).toBe(1);
      const left = await pool.query<{ plan_id: string }>(
        'select plan_id from trip_positions where plan_id = any($1)',
        [[old, boundary]],
      );
      expect(left.rows).toEqual([{ plan_id: boundary }]);
    });

    it('walks from a position: cleared from finished and abandoned trips, kept while one is on (F10)', async () => {
      const d = await device();
      const told = { leaveAt: '2026-11-24T13:30:00Z', tripId: 'T', positionWalkMin: 17 };
      const plan = async (state: string, serviceDate: string, monitor: object) => {
        // One class per plan: the slot (device, date, kind, class) is unique.
        const id = await insertPlan(pool, d, await item(d), serviceDate);
        await pool.query(
          'update commute_plans set state = $2, monitor = $3, leave_at = $4 where id = $1',
          [id, state, JSON.stringify(monitor), `${serviceDate}T13:30:00Z`],
        );
        return id;
      };
      const done = await plan('DONE', '2026-11-24', { sent: 1, told });
      // The oldest plan still held, and a crash's leftover intent.
      const oldest = await plan('EXPIRED', '2026-10-26', { told });
      const pending = await plan('SKIPPED', '2026-11-24', {
        told: null,
        pending: { state: { told } },
      });
      // Never finished (say the server was down): the monitor no longer loads it.
      const abandoned = await plan('LEAVE_SENT', '2026-11-23', { told });
      const running = await plan('LEAVE_SENT', '2026-11-25', { told });
      const plain = await plan('DONE', '2026-11-24', { told: null });

      const result = await enforceRetention(pool, clock);
      expect(result.positionWalksCleared).toBe(4);
      const rows = await pool.query<{ id: string; monitor: unknown }>(
        'select id, monitor from commute_plans where device_id = $1',
        [d],
      );
      const kept = { leaveAt: told.leaveAt, tripId: told.tripId };
      expect(Object.fromEntries(rows.rows.map((r) => [r.id, r.monitor]))).toEqual({
        [done]: { sent: 1, told: kept },
        [oldest]: { told: kept },
        [pending]: { told: null, pending: { state: { told: kept } } },
        [abandoned]: { told: kept },
        [running]: { told },
        [plain]: { told: null },
      });
    });

    it('is idempotent: a second run the same night changes nothing', async () => {
      await enforceRetention(pool, clock);
      expect(await enforceRetention(pool, clock)).toEqual({
        devicesDeleted: 0,
        scheduleItemsDeleted: 0,
        commutePlansDeleted: 0,
        notificationsDeleted: 0,
        feedbackUnlinked: 0,
        feedbackDeleted: 0,
        tripPositionsDeleted: 0,
        positionWalksCleared: 0,
      });
    });

    // §9 rows with no table yet; each needs its rule here when its table lands.
    it.todo('crowd reports: unlinked from the device after 24 h (Phase 2; no table yet)');
    it.todo('trip history: deleted after 12 months (Phase 2, F12)');
    it.todo('in-app choices: kept as long as the device (Phase 2, F6)');
    it.todo('shared arrival links: expire when the trip ends (Phase 2, F14)');
    it.todo(
      'skips: no §9 row yet; proposed "past skips purged" awaits founders (DECISIONS 2026-11-25)',
    );
  },
);
