import { describe, expect, it } from 'vitest';
import { createApiClient } from './client';
import { ApiClientError } from './errors';
import { getNextTrip, nearbyRequest } from './next-trip';
import { memorySecretStore } from './secret-store';
import { BASE, fakeServer, json, type Call } from './testing';

const ITEM = '22222222-2222-4222-8222-222222222222';
const NO_ROUTE = {
  item_id: ITEM,
  as_of: '2026-11-30T23:47:38Z',
  realtime_as_of: null,
  class_start_at: '2026-12-01T00:50:00Z',
  target_at: '2026-12-01T00:40:00Z',
  status: 'no_route',
  primary: null,
  backup: null,
  walk_instead_minutes: null,
};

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

const near = (id: string, walkMin: number) => ({
  stop: { stop_id: id, code: '1', name: id, lat: 43.0, lon: -81.2 },
  distanceM: walkMin * 60,
  walkMin,
});

describe('nearbyRequest', () => {
  it('sends stop ids and walks only, never a position', () => {
    const body = nearbyRequest([near('DUNDCLK4', 2), near('DUNDADE2', 5)]);
    expect(body).toEqual({
      from: 'nearby',
      stops: [
        { stop_id: 'DUNDCLK4', walk_minutes: 2 },
        { stop_id: 'DUNDADE2', walk_minutes: 5 },
      ],
    });
    const text = JSON.stringify(body);
    expect(text).not.toMatch(/lat|lon|43\.0|-81\.2/);
  });

  it('keeps the 10 nearest within a 20 min walk; none left is null', () => {
    const many = Array.from({ length: 12 }, (_, i) => near(`S${String(i)}`, 1 + i));
    expect(nearbyRequest(many)?.stops).toHaveLength(10);
    expect(nearbyRequest([near('FAR', 21)])).toBeNull();
    expect(nearbyRequest([])).toBeNull();
  });
});

describe('getNextTrip', () => {
  it('posts the body to the class path, with device auth', async () => {
    const { api, server } = client(() => json(200, NO_ROUTE));
    expect((await getNextTrip(api, ITEM, { from: 'home' })).status).toBe('no_route');
    const call = server.calls.at(-1);
    expect(call?.method).toBe('POST');
    expect(call?.path).toBe(`/v1/schedule-items/${ITEM}/next-trip`);
    expect(call?.body).toEqual({ from: 'home' });
    expect(call?.authorization).toMatch(/^Bearer /);
  });

  it('refuses to send anything the API would reject (e.g. coordinates)', async () => {
    const { api, server } = client(() => json(200, NO_ROUTE));
    const before = server.calls.length;
    const bad = { from: 'nearby', stops: [{ stop_id: 'X', walk_minutes: 2, lat: 43 }] };
    await expect(getNextTrip(api, ITEM, bad as never)).rejects.toMatchObject({
      kind: 'invalid_request',
    });
    expect(server.calls.length).toBe(before);
  });

  it('reports the server’s error code (e.g. outside_window)', async () => {
    const { api } = client(() =>
      json(409, { error: { code: 'outside_window', message: 'Outside' } }),
    );
    const err = await getNextTrip(api, ITEM, { from: 'home' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect((err as ApiClientError).code).toBe('outside_window');
  });
});
