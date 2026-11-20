import { describe, expect, it } from 'vitest';
import { ErrorResponse, HealthResponse, StatusResponse } from '@bustle/shared';
import { buildApp } from './app.ts';

const dbUp = () => Promise.resolve(true);

describe('GET /v1/health', () => {
  it('answers ok without touching the database', async () => {
    const app = buildApp({ checkDatabase: () => Promise.reject(new Error('must not be called')) });
    const res = await app.inject({ method: 'GET', url: '/v1/health' });
    expect(res.statusCode).toBe(200);
    expect(HealthResponse.parse(res.json())).toEqual({ status: 'ok' });
  });
});

describe('GET /v1/status', () => {
  it('reports the database ok and feed fields as unknown (null) before M1', async () => {
    const app = buildApp({ checkDatabase: dbUp });
    const res = await app.inject({ method: 'GET', url: '/v1/status' });
    expect(res.statusCode).toBe(200);
    expect(StatusResponse.parse(res.json())).toEqual({
      database: 'ok',
      static_feed_version: null,
      realtime_feed_age_seconds: null,
    });
  });

  it('returns 503 and "unreachable" when the database check throws', async () => {
    const app = buildApp({
      checkDatabase: () => Promise.reject(new Error('connect ECONNREFUSED')),
    });
    const res = await app.inject({ method: 'GET', url: '/v1/status' });
    expect(res.statusCode).toBe(503);
    expect(StatusResponse.parse(res.json()).database).toBe('unreachable');
    expect(res.body).not.toContain('ECONNREFUSED');
  });

  it('returns 503 when the database check answers false', async () => {
    const app = buildApp({ checkDatabase: () => Promise.resolve(false) });
    const res = await app.inject({ method: 'GET', url: '/v1/status' });
    expect(res.statusCode).toBe(503);
    expect(StatusResponse.parse(res.json()).database).toBe('unreachable');
  });
});

describe('error shape', () => {
  it('unknown routes return 404 with the standard error body', async () => {
    const app = buildApp({ checkDatabase: dbUp });
    const res = await app.inject({ method: 'GET', url: '/v1/nope' });
    expect(res.statusCode).toBe(404);
    expect(ErrorResponse.parse(res.json()).error.code).toBe('not_found');
  });

  it('unexpected errors return 500 without the message or stack', async () => {
    const app = buildApp({ checkDatabase: dbUp });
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
    const app = buildApp({ checkDatabase: dbUp });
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
    const app = buildApp({ checkDatabase: dbUp });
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
