import pg from 'pg';
import { describe, expect, it } from 'vitest';
import {
  ErrorResponse,
  FeedHealthResponse,
  HealthResponse,
  StatusResponse,
  systemClock,
} from '@busward/shared';
import { buildApp as buildAppWith, type AppDeps } from './app.ts';

// These routes never touch the pool; a pool is lazy and connects only when queried.
const buildApp = (
  deps: Omit<
    AppDeps,
    | 'pool'
    | 'clock'
    | 'timetables'
    | 'currentTripUpdates'
    | 'currentVehiclePositions'
    | 'feedHealth'
  > &
    Partial<Pick<AppDeps, 'feedHealth'>>,
) =>
  buildAppWith({
    feedHealth: () => Promise.reject(new Error('must not be called')),
    ...deps,
    pool: new pg.Pool(),
    clock: systemClock,
    timetables: { forDate: () => Promise.reject(new Error('must not be called')) },
    currentTripUpdates: () => null,
    currentVehiclePositions: () => null,
  });

const dbUp = () => Promise.resolve(true);
const noVersion = () => Promise.resolve(null);
const noFeed = () => null;

describe('GET /v1/health', () => {
  it('answers ok without touching the database', async () => {
    const app = buildApp({
      realtimeFeedAgeSeconds: noFeed,
      currentAlerts: () => null,
      staticFeedVersion: noVersion,
      checkDatabase: () => Promise.reject(new Error('must not be called')),
    });
    const res = await app.inject({ method: 'GET', url: '/v1/health' });
    expect(res.statusCode).toBe(200);
    expect(HealthResponse.parse(res.json())).toEqual({ status: 'ok' });
  });
});

describe('GET /v1/health/feeds', () => {
  const app = (result: FeedHealthResponse) =>
    buildApp({
      realtimeFeedAgeSeconds: noFeed,
      currentAlerts: () => null,
      staticFeedVersion: () => Promise.reject(new Error('must not be called')),
      checkDatabase: () => Promise.reject(new Error('must not be called')),
      feedHealth: () => Promise.resolve(result),
    });

  it('answers 200 when the feeds are healthy, with no device secret', async () => {
    const res = await app({ status: 'ok', realtime: 'quiet', static: 'ok' }).inject({
      method: 'GET',
      url: '/v1/health/feeds',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', realtime: 'quiet', static: 'ok' });
  });

  it('answers 503 naming the failing check, so an uptime monitor alerts', async () => {
    const res = await app({ status: 'unhealthy', realtime: 'down', static: 'ok' }).inject({
      method: 'GET',
      url: '/v1/health/feeds',
    });
    expect(res.statusCode).toBe(503);
    expect(FeedHealthResponse.parse(res.json())).toEqual({
      status: 'unhealthy',
      realtime: 'down',
      static: 'ok',
    });
  });

  it('a failing feed never changes /v1/health (Fly restarts the machine on that one)', async () => {
    const res = await app({ status: 'unhealthy', realtime: 'down', static: 'invalid' }).inject({
      method: 'GET',
      url: '/v1/health',
    });
    expect(res.statusCode).toBe(200);
  });
});

describe('GET /v1/status', () => {
  it('reports the database ok and feed fields as unknown (null) when nothing is loaded', async () => {
    const app = buildApp({
      realtimeFeedAgeSeconds: noFeed,
      currentAlerts: () => null,
      staticFeedVersion: noVersion,
      checkDatabase: dbUp,
    });
    const res = await app.inject({ method: 'GET', url: '/v1/status' });
    expect(res.statusCode).toBe(200);
    expect(StatusResponse.parse(res.json())).toEqual({
      database: 'ok',
      static_feed_version: null,
      realtime_feed_age_seconds: null,
    });
  });

  it('reports the real-time feed age from the poller', async () => {
    const app = buildApp({
      checkDatabase: dbUp,
      staticFeedVersion: noVersion,
      realtimeFeedAgeSeconds: () => 42,
      currentAlerts: () => null,
    });
    const res = await app.inject({ method: 'GET', url: '/v1/status' });
    expect(StatusResponse.parse(res.json()).realtime_feed_age_seconds).toBe(42);
  });

  it('reports the static feed version in force today', async () => {
    const app = buildApp({
      realtimeFeedAgeSeconds: noFeed,
      currentAlerts: () => null,
      checkDatabase: dbUp,
      staticFeedVersion: () => Promise.resolve('2026 November_20261111'),
    });
    const res = await app.inject({ method: 'GET', url: '/v1/status' });
    expect(res.statusCode).toBe(200);
    expect(StatusResponse.parse(res.json()).static_feed_version).toBe('2026 November_20261111');
  });

  it('reports the version as unknown (null), not an error, when its lookup fails', async () => {
    const app = buildApp({
      realtimeFeedAgeSeconds: noFeed,
      currentAlerts: () => null,
      checkDatabase: dbUp,
      staticFeedVersion: () => Promise.reject(new Error('relation "feed_versions" does not exist')),
    });
    const res = await app.inject({ method: 'GET', url: '/v1/status' });
    expect(res.statusCode).toBe(200);
    expect(StatusResponse.parse(res.json()).static_feed_version).toBeNull();
    expect(res.body).not.toContain('feed_versions');
  });

  it('does not look up the version when the database is down', async () => {
    const app = buildApp({
      realtimeFeedAgeSeconds: noFeed,
      currentAlerts: () => null,
      checkDatabase: () => Promise.resolve(false),
      staticFeedVersion: () => Promise.reject(new Error('must not be called')),
    });
    const res = await app.inject({ method: 'GET', url: '/v1/status' });
    expect(res.statusCode).toBe(503);
    expect(StatusResponse.parse(res.json()).static_feed_version).toBeNull();
  });

  it('returns 503 and "unreachable" when the database check throws', async () => {
    const app = buildApp({
      realtimeFeedAgeSeconds: noFeed,
      currentAlerts: () => null,
      staticFeedVersion: noVersion,
      checkDatabase: () => Promise.reject(new Error('connect ECONNREFUSED')),
    });
    const res = await app.inject({ method: 'GET', url: '/v1/status' });
    expect(res.statusCode).toBe(503);
    expect(StatusResponse.parse(res.json()).database).toBe('unreachable');
    expect(res.body).not.toContain('ECONNREFUSED');
  });

  it('returns 503 when the database check answers false', async () => {
    const app = buildApp({
      realtimeFeedAgeSeconds: noFeed,
      currentAlerts: () => null,
      staticFeedVersion: noVersion,
      checkDatabase: () => Promise.resolve(false),
    });
    const res = await app.inject({ method: 'GET', url: '/v1/status' });
    expect(res.statusCode).toBe(503);
    expect(StatusResponse.parse(res.json()).database).toBe('unreachable');
  });
});

describe('error shape', () => {
  it('unknown routes return 404 with the standard error body', async () => {
    const app = buildApp({
      realtimeFeedAgeSeconds: noFeed,
      currentAlerts: () => null,
      staticFeedVersion: noVersion,
      checkDatabase: dbUp,
    });
    const res = await app.inject({ method: 'GET', url: '/v1/nope' });
    expect(res.statusCode).toBe(404);
    expect(ErrorResponse.parse(res.json()).error.code).toBe('not_found');
  });

  it('unexpected errors return 500 without the message or stack', async () => {
    const app = buildApp({
      realtimeFeedAgeSeconds: noFeed,
      currentAlerts: () => null,
      staticFeedVersion: noVersion,
      checkDatabase: dbUp,
    });
    app.get('/v1/boom', () => {
      throw new Error('secret internal detail at /srv/app.ts:12');
    });
    const res = await app.inject({ method: 'GET', url: '/v1/boom' });
    expect(res.statusCode).toBe(500);
    expect(ErrorResponse.parse(res.json()).error.code).toBe('internal');
    expect(res.body).not.toContain('secret internal detail');
    expect(res.body).not.toContain('app.ts');
  });

  it('client errors (bad JSON) return 400 with the standard body and no parser detail', async () => {
    const app = buildApp({
      realtimeFeedAgeSeconds: noFeed,
      currentAlerts: () => null,
      staticFeedVersion: noVersion,
      checkDatabase: dbUp,
    });
    app.post('/v1/echo', () => ({}));
    const res = await app.inject({
      method: 'POST',
      url: '/v1/echo',
      headers: { 'content-type': 'application/json' },
      payload: '{"not json',
    });
    expect(res.statusCode).toBe(400);
    expect(ErrorResponse.parse(res.json()).error.code).toBe('bad_request');
    expect(res.body).not.toMatch(/Unexpected|JSON at position/);
  });

  it('bodies over 64 kB are rejected with 413 and the standard body', async () => {
    const app = buildApp({
      realtimeFeedAgeSeconds: noFeed,
      currentAlerts: () => null,
      staticFeedVersion: noVersion,
      checkDatabase: dbUp,
    });
    app.post('/v1/echo', () => ({}));
    const res = await app.inject({
      method: 'POST',
      url: '/v1/echo',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ x: 'a'.repeat(64 * 1024) }),
    });
    expect(res.statusCode).toBe(413);
    expect(ErrorResponse.parse(res.json()).error.code).toBe('bad_request');
  });
});
