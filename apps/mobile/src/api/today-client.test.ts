import { describe, expect, it } from 'vitest';
import { departuresAt, HOME, outbound, PLAN_ID, todayResponse } from '../today/fixtures';
import { createApiClient } from './client';
import { ApiClientError } from './errors';
import { memorySecretStore } from './secret-store';
import { BASE, fakeServer, json } from './testing';

// The M7 calls: paths and methods as the server routes expect (apps/server/src/api/today.ts,
// departures.ts, alerts.ts, missed.ts, skips.ts), and answers parsed with the API schemas.

function setup(server: ReturnType<typeof fakeServer>) {
  return createApiClient({
    baseUrl: BASE,
    fetch: server.fetch,
    secretStore: memorySecretStore(),
    device: { platform: 'ios', app_version: '0.1.0' },
  });
}

describe('M7 client calls', () => {
  it('GET /v1/today', async () => {
    const body = todayResponse([outbound()]);
    const server = fakeServer(() => json(200, body));
    await expect(setup(server).getToday()).resolves.toEqual(body);
    expect(server.calls.at(-1)).toMatchObject({ method: 'GET', path: '/v1/today' });
  });

  it('rejects a /today answer that claims live times (the schema allows only "scheduled")', async () => {
    const body = { ...todayResponse([]), times: 'live' };
    const client = setup(fakeServer(() => json(200, body)));
    await expect(client.getToday()).rejects.toMatchObject({ kind: 'bad_response' });
  });

  it('GET /v1/departures with the stop id encoded', async () => {
    const server = fakeServer(() => json(200, departuresAt(HOME, [{}])));
    await setup(server).getDepartures(HOME);
    expect(server.calls.at(-1)?.path).toBe(`/v1/departures?stop_id=${HOME}`);
    await setup(server)
      .getDepartures('a b&c')
      .catch(() => undefined);
    expect(server.calls.at(-1)?.path).toBe('/v1/departures?stop_id=a%20b%26c');
  });

  it('GET /v1/alerts with the routes, and refuses an empty or oversized list unsent', async () => {
    const server = fakeServer(() => json(200, { as_of: '2026-11-26T13:29:45Z', alerts: [] }));
    const client = setup(server);
    await client.getAlerts(['02', '13']);
    expect(server.calls.at(-1)?.path).toBe('/v1/alerts?routes=02,13');
    const sent = server.calls.length;
    await expect(client.getAlerts([])).rejects.toBeInstanceOf(ApiClientError);
    const tooMany = Array.from({ length: 21 }, (_, i) => String(i));
    await expect(client.getAlerts(tooMany)).rejects.toMatchObject({ kind: 'invalid_request' });
    expect(server.calls.length).toBe(sent);
  });

  it('POST /v1/plans/:id/missed and /skip', async () => {
    const server = fakeServer((call) =>
      call.path.endsWith('/missed')
        ? json(200, { id: PLAN_ID, state: 'REPLANNED', leave_at: '2026-11-26T13:47:00Z' })
        : json(200, { id: PLAN_ID, state: 'SKIPPED', skips: [] }),
    );
    const client = setup(server);
    await expect(client.reportMissed(PLAN_ID)).resolves.toMatchObject({ state: 'REPLANNED' });
    expect(server.calls.at(-1)).toMatchObject({
      method: 'POST',
      path: `/v1/plans/${PLAN_ID}/missed`,
    });
    await expect(client.skipPlan(PLAN_ID)).resolves.toMatchObject({ state: 'SKIPPED' });
    expect(server.calls.at(-1)).toMatchObject({
      method: 'POST',
      path: `/v1/plans/${PLAN_ID}/skip`,
    });
  });

  it('passes on the server’s error codes', async () => {
    const client = setup(
      fakeServer(() => json(409, { error: { code: 'too_late', message: 'started' } })),
    );
    await expect(client.skipPlan(PLAN_ID)).rejects.toMatchObject({ code: 'too_late', status: 409 });
  });
});
