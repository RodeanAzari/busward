import { describe, expect, it } from 'vitest';
import { createApiClient } from './client';
import { ApiClientError } from './errors';
import { memorySecretStore } from './secret-store';
import { BASE, fakeServer, json, type Call } from './testing';
import { getPlanVehicle } from './vehicle';

const PLAN = '0d1f6a6e-8c43-4f43-9b5a-2b6c2a9c3e11';

function client(handler: (call: Call) => Response) {
  const server = fakeServer(handler);
  const api = createApiClient({
    baseUrl: BASE,
    fetch: server.fetch,
    secretStore: memorySecretStore(),
    device: { platform: 'android', app_version: '0.1.0' },
  });
  return { api, server };
}

const NONE = {
  plan_id: PLAN,
  as_of: '2026-12-08T13:40:00Z',
  trip: null,
  vehicle: null,
  reason: 'no_trip',
};

describe('getPlanVehicle', () => {
  it('asks for the plan in the path with device auth, no query string', async () => {
    const { api, server } = client(() => json(200, NONE));
    // A server from before "Where's my bus" sends no `progress`: read as none.
    expect(await getPlanVehicle(api, PLAN)).toEqual({ ...NONE, progress: null });
    const call = server.calls.at(-1);
    expect(call?.method).toBe('GET');
    expect(call?.path).toBe(`/v1/plans/${PLAN}/vehicle`);
    expect(call?.authorization).toMatch(/^Bearer /);
  });

  it('a bus from a server without `status` is on the planned trip (all it matched)', async () => {
    const vehicle = {
      lat: 43.002159,
      lon: -81.17347,
      bearing: 344,
      recorded_at: '2026-12-08T13:39:20Z',
      age_seconds: 40,
    };
    const old = client(() => json(200, { ...NONE, reason: null, vehicle }));
    expect((await getPlanVehicle(old.api, PLAN)).vehicle?.status).toBe('on_this_trip');
    const now = client(() =>
      json(200, {
        ...NONE,
        reason: null,
        vehicle: { ...vehicle, status: 'finishing_previous_trip' },
      }),
    );
    expect((await getPlanVehicle(now.api, PLAN)).vehicle?.status).toBe('finishing_previous_trip');
  });

  it('a 404 (not this device’s plan) and a malformed answer are errors, not empty data', async () => {
    const missing = client(() => json(404, { error: { code: 'not_found', message: 'x' } }));
    await expect(getPlanVehicle(missing.api, PLAN)).rejects.toBeInstanceOf(ApiClientError);
    const bad = client(() => json(200, { ...NONE, vehicle: { lat: 'north' } }));
    await expect(getPlanVehicle(bad.api, PLAN)).rejects.toMatchObject({ kind: 'bad_response' });
  });
});
