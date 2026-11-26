import { describe, expect, it, vi } from 'vitest';
import { createApiClient, type ApiClientOptions } from './client';
import { ApiClientError } from './errors';
import { memorySecretStore, type SecretStore } from './secret-store';
import { BASE, fakeServer, json, noContent, type Call } from './testing';

const ITEM_ID = '0b9c6f0e-1c1a-4d38-9a49-2a3c2b1f7e10';
const DEVICE = { platform: 'ios', app_version: '0.1.0' } as const;

const settings = {
  arrive_buffer_min: 10,
  heads_up_min: 10,
  home_gap_min: 180,
  quiet_hours: null,
  show_class_names: false,
};

const item = {
  label: 'CS 1027',
  building_code: 'MC',
  room: '110',
  weekdays: [1, 3],
  start_secs: 9 * 3600 + 30 * 60,
  end_secs: 10 * 3600 + 30 * 60,
  first_date: '2027-01-06',
  last_date: '2027-04-07',
};

function setup(
  server: ReturnType<typeof fakeServer>,
  store: SecretStore = memorySecretStore(),
  extra: Partial<ApiClientOptions> = {},
) {
  const onDeviceReplaced = vi.fn<() => void>();
  const client = createApiClient({
    baseUrl: BASE,
    fetch: server.fetch,
    secretStore: store,
    device: DEVICE,
    onDeviceReplaced,
    ...extra,
  });
  return { client, store, onDeviceReplaced };
}

const bearerOf = (call: Call | undefined) => call?.authorization?.replace(/^Bearer /, '');

async function rejection(promise: Promise<unknown>): Promise<ApiClientError> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof ApiClientError) return err;
    throw err;
  }
  throw new Error('expected the call to fail');
}

describe('device identity (CLAUDE.md §10.3)', () => {
  it('registers on first need, keeps the secret in the store and sends it as a bearer token', async () => {
    const server = fakeServer(() => json(200, { places: [] }));
    const { client, store } = setup(server);

    await client.getPlaces();

    expect(server.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /v1/devices',
      'GET /v1/places',
    ]);
    expect(server.calls[0]?.authorization).toBeUndefined();
    expect(server.calls[0]?.body).toEqual(DEVICE);
    const stored = await store.get();
    expect(stored).not.toBeNull();
    expect(bearerOf(server.calls[1])).toBe(stored);
  });

  it('reuses a stored secret without registering again', async () => {
    const server = fakeServer(() => json(200, { places: [] }));
    const first = setup(server);
    await first.client.getPlaces();
    // A new client over the same store is the app after a restart.
    const second = setup(server, first.store);
    await second.client.getPlaces();
    expect(server.registrations()).toBe(1);
  });

  it('registers one device for a burst of first calls', async () => {
    const server = fakeServer((c) =>
      c.path === '/v1/places' ? json(200, { places: [] }) : json(200, settingsResponse()),
    );
    const { client } = setup(server);
    await Promise.all([client.getPlaces(), client.getSettings(), client.getPlaces()]);
    expect(server.registrations()).toBe(1);
  });

  it('after a 401, clears the secret, registers once and retries once', async () => {
    const server = fakeServer(() => json(200, { places: [] }));
    const { client, store, onDeviceReplaced } = setup(server);
    await client.getPlaces();
    const old = await store.get();
    server.revoke(old ?? '');

    await expect(client.getPlaces()).resolves.toEqual({ places: [] });

    expect(server.registrations()).toBe(2);
    expect(onDeviceReplaced).toHaveBeenCalledTimes(1);
    const fresh = await store.get();
    expect(fresh).not.toBe(old);
    expect(bearerOf(server.calls.at(-1))).toBe(fresh);
  });

  it('gives up after one retry when the new secret is rejected too, without looping', async () => {
    // Reject every secret, including freshly issued ones.
    const rejectAll = fakeServer(() =>
      json(401, { error: { code: 'unauthorized', message: 'x' } }),
    );
    const { client } = setup(rejectAll);

    const err = await rejection(client.getPlaces());
    expect(err.kind).toBe('http');
    expect(err.status).toBe(401);
    expect(err.code).toBe('unauthorized');
    expect(rejectAll.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /v1/devices',
      'GET /v1/places',
      'POST /v1/devices',
      'GET /v1/places',
    ]);
  });

  it('replaces the device once when several calls see the same secret rejected', async () => {
    const server = fakeServer((c) =>
      c.path === '/v1/places' ? json(200, { places: [] }) : json(200, settingsResponse()),
    );
    const { client, store, onDeviceReplaced } = setup(server);
    await client.getPlaces();
    server.revoke((await store.get()) ?? '');

    await Promise.all([client.getPlaces(), client.getSettings(), client.getPlaces()]);

    expect(server.registrations()).toBe(2);
    expect(onDeviceReplaced).toHaveBeenCalledTimes(1);
  });

  it('tries to register again on the next call after a failed registration', async () => {
    let fail = true;
    const server = fakeServer(() => json(200, { places: [] }));
    const flaky: typeof server.fetch = (url, init) =>
      fail && url.endsWith('/v1/devices')
        ? Promise.resolve(json(503, { error: { code: 'unavailable', message: 'down' } }))
        : server.fetch(url, init);
    const { client, store } = setup({ ...server, fetch: flaky });

    expect((await rejection(client.getPlaces())).status).toBe(503);
    expect(await store.get()).toBeNull();
    fail = false;
    await expect(client.getPlaces()).resolves.toEqual({ places: [] });
  });

  it('never puts the secret in an error message', async () => {
    const server = fakeServer(() => {
      throw new TypeError('Network request failed');
    });
    const { client, store } = setup(server);
    const err = await rejection(client.getPlaces());
    const secret = (await store.get()) ?? 'missing';
    expect(err.kind).toBe('network');
    expect(err.message).not.toContain(secret);
    expect(JSON.stringify(err)).not.toContain(secret);
  });
});

describe('delete my data (CLAUDE.md §9)', () => {
  it('deletes the device on the server, then forgets the secret', async () => {
    const server = fakeServer();
    const { client, store } = setup(server);
    await client.putPushToken({ push_token: 'ExponentPushToken[abc123]', platform: 'ios' });
    const secret = await store.get();

    await client.deleteDevice();

    const last = server.calls.at(-1);
    expect(`${last?.method ?? ''} ${last?.path ?? ''}`).toBe('DELETE /v1/devices/me');
    expect(bearerOf(last)).toBe(secret);
    expect(await store.get()).toBeNull();
  });

  it('treats a device the server no longer knows as deleted, and does not register a new one', async () => {
    const server = fakeServer();
    const store = memorySecretStore('0b9c6f0e-1c1a-4d38-9a49-2a3c2b1f7e10.unknown');
    const { client } = setup(server, store);
    await client.deleteDevice();
    expect(server.registrations()).toBe(0);
    expect(await store.get()).toBeNull();
  });

  it('sends nothing when there is no device yet', async () => {
    const server = fakeServer();
    const { client } = setup(server);
    await client.deleteDevice();
    expect(server.calls).toEqual([]);
  });

  it('keeps the secret when the server cannot be reached, so the student can retry', async () => {
    const server = fakeServer(() => json(500, { error: { code: 'internal', message: 'x' } }));
    const { client, store } = setup(server);
    await rejection(client.getPlaces());
    const secret = await store.get();

    const err = await rejection(client.deleteDevice());
    expect(err.status).toBe(500);
    expect(await store.get()).toBe(secret);
  });

  it('registers a fresh device on the next call after a deletion', async () => {
    const server = fakeServer(() => json(200, { places: [] }));
    const { client, store } = setup(server);
    await client.getPlaces();
    const old = await store.get();
    await client.deleteDevice();
    server.revoke(old ?? '');
    await client.getPlaces();
    expect(server.registrations()).toBe(2);
    expect(await store.get()).not.toBe(old);
  });
});

describe('endpoints', () => {
  it('sends validated bodies with defaults applied, and parses the answers', async () => {
    const server = fakeServer((c) => {
      if (c.path === '/v1/places') return json(200, c.body);
      if (c.path === '/v1/schedule-items') return json(201, { ...(c.body as object), id: ITEM_ID });
      if (c.path === '/v1/settings') return json(200, settingsResponse());
      return noContent();
    });
    const { client } = setup(server);

    const places = await client.putPlaces({ places: [{ stop_id: 'RICHCHE2' }] });
    expect(places).toEqual({ places: [{ stop_id: 'RICHCHE2', walk_minutes: 4, label: null }] });
    expect(server.calls.at(-1)?.body).toEqual(places);

    const created = await client.createScheduleItem(item);
    expect(created).toMatchObject({ id: ITEM_ID, kind: 'class', interval_weeks: 1, exdates: [] });

    await expect(client.putSettings(settings)).resolves.toEqual(settingsResponse());
    expect(server.calls.at(-1)?.method).toBe('PUT');
  });

  it('puts the encoded item ID in the path', async () => {
    const server = fakeServer((c) => json(200, { ...(c.body as object), id: ITEM_ID }));
    const { client } = setup(server);
    await client.updateScheduleItem(ITEM_ID, item);
    expect(server.calls.at(-1)?.path).toBe(`/v1/schedule-items/${ITEM_ID}`);
    await client.updateScheduleItem('a/b?c', item).catch(() => undefined);
    expect(server.calls.at(-1)?.path).toBe('/v1/schedule-items/a%2Fb%3Fc');
  });

  it('rejects an invalid body before sending it, naming fields but not values', async () => {
    const server = fakeServer();
    const { client } = setup(server);
    const err = await rejection(
      client.createScheduleItem({ ...item, label: 'Secret seminar', end_secs: item.start_secs }),
    );
    expect(err.kind).toBe('invalid_request');
    expect(err.message).toContain('end_secs');
    expect(err.message).not.toContain('Secret seminar');
    expect(server.calls).toEqual([]);
  });

  it('maps the API error shape to a typed error', async () => {
    const server = fakeServer(() =>
      json(422, { error: { code: 'unknown_stop', message: 'One or more stops do not exist' } }),
    );
    const { client } = setup(server);
    const err = await rejection(client.putPlaces({ places: [{ stop_id: 'NOPE' }] }));
    expect(err).toMatchObject({ kind: 'http', status: 422, code: 'unknown_stop' });
  });

  it('reports an answer that breaks the schema as bad_response', async () => {
    const server = fakeServer(() => json(200, { places: [{ stop_id: '' }] }));
    const { client } = setup(server);
    expect((await rejection(client.getPlaces())).kind).toBe('bad_response');
  });

  it('fails every call when the build has no API base URL, without sending anything', async () => {
    const server = fakeServer();
    const { client } = setup(server, memorySecretStore(), { baseUrl: undefined });
    expect((await rejection(client.getStops())).kind).toBe('not_configured');
    expect(server.calls).toEqual([]);
  });

  it('accepts 204 for writes without a body', async () => {
    const server = fakeServer();
    const { client } = setup(server);
    await expect(client.deleteScheduleItem(ITEM_ID)).resolves.toBeUndefined();
    await expect(
      client.putPushToken({ push_token: 'ExpoPushToken[x-y_z]', platform: 'android' }),
    ).resolves.toBeUndefined();
  });
});

function settingsResponse() {
  return { ...settings, paused_until: null };
}
