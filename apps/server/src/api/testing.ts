// Helpers shared by the API integration tests. Not imported by production code.

import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { CreateDeviceResponse, type ScheduleItemInput } from '@bustle/shared';
import { buildApp, type AppDeps } from '../app.ts';
import { loadStaticFeed } from '../feeds/static-loader.ts';

/** Real LTC feed for routes 02 and 13, in force 2026-11-29 to 2027-02-06. */
export const FIXTURE_ZIP = new Uint8Array(
  readFileSync(new URL('../../../../data/fixtures/ltc/2026-11-24/static.zip', import.meta.url)),
);
/** Real stops from that feed. */
export const STOP_A = 'ADELOSG1';
export const STOP_B = 'ADMIBON2';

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
) {
  return buildApp({
    currentAlerts,
    pool,
    clock,
    checkDatabase: () => Promise.resolve(true),
    staticFeedVersion: () => Promise.resolve(null),
    realtimeFeedAgeSeconds: () => null,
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
