// Helpers shared by the API integration tests. Not imported by production code.

import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { loadStandInStops } from '@busward/campus/stand-in';
import { CreateDeviceResponse, type ScheduleItemInput } from '@busward/shared';
import { buildApp, type AppDeps } from '../app.ts';
import { createCampusStops } from '../engine/campus-stops.ts';
import { createTimetables } from '../engine/timetables.ts';
import { loadStaticFeed } from '../feeds/static-loader.ts';

/** Real LTC feed for routes 02 and 13, in force 2026-11-29 to 2027-02-06. */
export const FIXTURE_ZIP = new Uint8Array(
  readFileSync(new URL('../../../../data/fixtures/ltc/2026-11-24/static.zip', import.meta.url)),
);
/** Real stops from that feed. */
export const STOP_A = 'ADELOSG1';
export const STOP_B = 'ADMIBON2';

/**
 * The stand-in campus stops for every building code, as before building data existed. For
 * suites about planning and monitoring mechanics whose expected buses were worked out with the
 * stand-in walks; per-building stops are tested in plan-device.test.ts.
 */
export function standInCampusStops() {
  return createCampusStops({
    buildings: [],
    overrides: [],
    walks: [],
    fallback: loadStandInStops(),
  });
}

/** A clock tests can move. Starts on a weekday before the fixture feed is in force. */
export function testClock(iso = '2026-11-25T14:00:00Z') {
  let now = Temporal.Instant.from(iso);
  return {
    clock: () => now,
    set: (to: string) => {
      now = Temporal.Instant.from(to);
    },
  };
}

export function apiApp(
  pool: pg.Pool,
  clock: AppDeps['clock'],
  logger?: AppDeps['logger'],
  currentAlerts: AppDeps['currentAlerts'] = () => null,
  onUserDataChanged?: AppDeps['onUserDataChanged'],
  currentTripUpdates: AppDeps['currentTripUpdates'] = () => null,
  currentVehiclePositions: AppDeps['currentVehiclePositions'] = () => null,
) {
  return buildApp({
    currentAlerts,
    currentTripUpdates,
    currentVehiclePositions,
    timetables: createTimetables(pool),
    campusStops: createCampusStops(),
    ...(onUserDataChanged === undefined ? {} : { onUserDataChanged }),
    pool,
    clock,
    checkDatabase: () => Promise.resolve(true),
    staticFeedVersion: () => Promise.resolve(null),
    realtimeFeedAgeSeconds: () => null,
    feedHealth: () => Promise.reject(new Error('feed health is not used here')),
    ...(logger === undefined ? {} : { logger }),
  });
}

export async function loadFixtureFeed(pool: pg.Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await loadStaticFeed(client, FIXTURE_ZIP, () => Temporal.Instant.from('2026-11-24T12:00:00Z'));
  } finally {
    client.release();
  }
}

let nextIp = 1;

export interface TestDevice {
  id: string;
  secret: string;
  headers: { authorization: string };
}

/** Create a device through the API, each from its own IP so the creation limit is not hit. */
export async function createDevice(app: FastifyInstance): Promise<TestDevice> {
  const n = nextIp++;
  const res = await app.inject({
    method: 'POST',
    url: '/v1/devices',
    remoteAddress: `10.0.${String(Math.floor(n / 250))}.${String((n % 250) + 1)}`,
    payload: { platform: 'ios', app_version: '1.0.0' },
  });
  if (res.statusCode !== 201) throw new Error(`device creation failed: ${res.body}`);
  const body = CreateDeviceResponse.parse(res.json());
  return {
    id: body.device_id,
    secret: body.secret,
    headers: { authorization: `Bearer ${body.secret}` },
  };
}

export const SAMPLE_ITEM = {
  label: 'CS 2210',
  building_code: 'MC',
  room: '110',
  weekdays: [1, 3, 5],
  start_secs: 9 * 3600 + 30 * 60,
  end_secs: 10 * 3600 + 20 * 60,
  first_date: '2027-01-06',
  last_date: '2027-04-07',
} satisfies ScheduleItemInput;

/**
 * A minimal NO_ROUTE commute row for `deviceId` and `itemId` (tests that need a plan id, e.g.
 * feedback), on the first loaded feed version; loads the fixture feed if none is loaded.
 */
export async function insertPlan(
  pool: pg.Pool,
  deviceId: string,
  itemId: string,
  serviceDate = '2026-12-01',
): Promise<string> {
  let v = await pool.query<{ id: number }>('select id from feed_versions order by id limit 1');
  if (v.rows.length === 0) {
    await loadFixtureFeed(pool);
    v = await pool.query<{ id: number }>('select id from feed_versions order by id limit 1');
  }
  const id = crypto.randomUUID();
  await pool.query(
    `insert into commute_plans (id, device_id, service_date, item_id, kind, state, target_at,
                                leave_at, plan, feed_version_id, updated_at)
     values ($1, $2, $5, $3, 'outbound', 'NO_ROUTE', $5::date + time '14:20' at time zone 'UTC',
             null, '{"status":"NO_ROUTE"}', $4, '2026-11-25T08:00:00Z')`,
    [id, deviceId, itemId, v.rows[0]?.id, serviceDate],
  );
  return id;
}

/** Every column, in every table, that holds a device id: named device_id or referencing devices. */
export async function deviceColumns(pool: pg.Pool): Promise<{ table: string; column: string }[]> {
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
