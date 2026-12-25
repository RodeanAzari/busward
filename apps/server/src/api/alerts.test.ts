import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeAlerts, type AlertsFeed } from '@busward/gtfs/rt-alerts';
import { AlertsResponse, ErrorResponse } from '@busward/shared';
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import { apiApp, createDevice, testClock, type TestDevice } from './testing.ts';

// Real alerts for routes 02, 04, 10, 17 at 2026-11-26T00:33:30Z.
const FEED = decodeAlerts(
  new Uint8Array(
    readFileSync(
      new URL(
        '../../../../data/fixtures/ltc/2026-11-25/rt/2026-11-26T00-33-41Z/alerts.pb',
        import.meta.url,
      ),
    ),
  ),
);

describe.skipIf(testDatabaseUrl === undefined)('GET /v1/alerts', { timeout: 30_000 }, () => {
  let pool: pg.Pool;
  let feed: AlertsFeed | null = FEED;
  const clock = testClock('2026-11-26T00:34:00Z');
  let app: FastifyInstance;
  let dev: TestDevice;
  beforeAll(async () => {
    pool = await freshTestPool();
    app = apiApp(pool, clock.clock, undefined, () => feed);
    dev = await createDevice(app);
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const get = (url: string, headers: Record<string, string> = dev.headers) =>
    app.inject({ url, headers });

  it('returns the active alerts on the requested routes, with the feed time', async () => {
    const res = await get('/v1/alerts?routes=04,17');
    expect(res.statusCode).toBe(200);
    const body = AlertsResponse.parse(res.json());
    expect(body.as_of).toBe('2026-11-26T00:33:30Z');
    expect(body.alerts.length).toBeGreaterThan(0);
    expect(body.alerts.every((a) => a.route_ids.some((r) => r === '04' || r === '17'))).toBe(true);
    // 62161: route 04, 23:53:00Z to 00:48:00Z (from the raw feed).
    expect(body.alerts.find((a) => a.id === '62161')).toMatchObject({
      effect: 'REDUCED_SERVICE',
      starts_at: '2026-11-25T23:53:00Z',
      ends_at: '2026-11-26T00:48:00Z',
    });
  });

  it('leaves out alerts that have ended', async () => {
    clock.set('2026-11-26T00:48:00Z');
    const body = AlertsResponse.parse((await get('/v1/alerts?routes=04')).json());
    expect(body.alerts.map((a) => a.id)).not.toContain('62161');
    clock.set('2026-11-26T00:34:00Z');
  });

  it('an open-ended alert has no end', async () => {
    const body = AlertsResponse.parse((await get('/v1/alerts?routes=10')).json());
    expect(body.alerts.find((a) => a.id === '57141')?.ends_at).toBeNull();
  });

  it('a route with no alerts gets an empty list, not an error', async () => {
    const body = AlertsResponse.parse((await get('/v1/alerts?routes=99')).json());
    expect(body.alerts).toEqual([]);
  });

  it('says alerts are unavailable (503), not "none", before any feed has arrived', async () => {
    feed = null;
    const res = await get('/v1/alerts?routes=02');
    feed = FEED;
    expect(res.statusCode).toBe(503);
    expect(ErrorResponse.parse(res.json()).error.code).toBe('alerts_unavailable');
  });

  it('rejects a missing, malformed or oversized routes list without echoing it', async () => {
    const tooMany = Array.from({ length: 21 }, (_, i) => String(i)).join(',');
    for (const q of [
      '',
      '?routes=',
      '?routes=02,,13',
      '?routes=<script>',
      `?routes=${tooMany}`,
      '?routes=02&x=1',
    ]) {
      const res = await get(`/v1/alerts${q}`);
      expect(res.statusCode, q).toBe(400);
      expect(res.body).not.toContain('script');
    }
  });

  it('requires a device secret', async () => {
    expect((await get('/v1/alerts?routes=02', {})).statusCode).toBe(401);
  });
});
