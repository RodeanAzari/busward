import { readdirSync, readFileSync } from 'node:fs';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { createLocationPref, memoryPrefStorage } from '../location/consent';
import { createPositionSender } from '../location/sender';
import { createApiClient } from './client';
import { memorySecretStore } from './secret-store';
import { outcomeOf, sendPosition } from './position';
import { BASE, fakeServer, json, noContent, type Call } from './testing';

// POST /v1/plans/:id/position (contract agreed 2026-12-07): 204 accepted; 404 not_found; 409
// outside_trip_window; 429 rate limited; 400 validation.

const PLAN = '0d1f6a6e-8c43-4f43-9b5a-2b6c2a9c3e11';
// Distinctive digits, so a leak anywhere is easy to find.
const LAT = 43.0123457;
const LON = -81.2765432;
const body = {
  lat: LAT,
  lon: LON,
  accuracy_m: 11.5,
  recorded_at: '2026-12-07T13:30:00.000Z',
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

const err = (status: number, code: string) => json(status, { error: { code, message: code } });

describe('sendPosition', () => {
  it('posts the position in the body, never the URL, with device auth', async () => {
    const { api, server } = client(() => noContent());
    expect(await sendPosition(api, PLAN, body)).toBe('accepted');
    const call = server.calls.at(-1);
    expect(call?.method).toBe('POST');
    expect(call?.path).toBe(`/v1/plans/${PLAN}/position`);
    expect(call?.path).not.toContain('43.');
    expect(call?.authorization).toMatch(/^Bearer /);
    expect(call?.body).toEqual(body);
  });

  it.each([
    [404, 'not_found', 'stop'],
    [409, 'outside_trip_window', 'stop'],
    [429, 'rate_limited', 'rate_limited'],
    [400, 'invalid_request', 'rejected'],
    [500, 'internal', 'failed'],
    [503, 'unavailable', 'failed'],
  ] as const)('maps %i %s to %s', async (status, code, outcome) => {
    const { api } = client(() => err(status, code));
    expect(await sendPosition(api, PLAN, body)).toBe(outcome);
  });

  it('a network failure is "failed", not thrown', async () => {
    const api = createApiClient({
      baseUrl: BASE,
      fetch: () => Promise.reject(new TypeError('Network request failed')),
      secretStore: memorySecretStore('s'),
      device: { platform: 'android', app_version: '0.1.0' },
    });
    expect(await sendPosition(api, PLAN, body)).toBe('failed');
  });

  it('refuses to send a body the API would reject, without sending it', async () => {
    const { api, server } = client(() => noContent());
    expect(await sendPosition(api, PLAN, { ...body, lat: 91 })).toBe('rejected');
    expect(await sendPosition(api, PLAN, { ...body, accuracy_m: -1 })).toBe('rejected');
    expect(await sendPosition(api, PLAN, { ...body, recorded_at: 'now' })).toBe('rejected');
    expect(await sendPosition(api, PLAN, { ...body, extra: 1 } as unknown as typeof body)).toBe(
      'rejected',
    );
    expect(server.calls.filter((c) => c.path.includes('position'))).toEqual([]);
  });

  it('outcomeOf covers every 2xx as accepted', () => {
    expect(outcomeOf(200)).toBe('accepted');
    expect(outcomeOf(204)).toBe('accepted');
    expect(outcomeOf(401)).toBe('rejected');
    expect(outcomeOf(502)).toBe('failed');
  });
});

describe('coordinates stay in memory (founder decision 2026-12-07, CLAUDE.md §10.4)', () => {
  it('a whole send leaves no coordinate in the query cache, stored choice or errors', async () => {
    const queryClient = new QueryClient();
    const storage = memoryPrefStorage();
    const pref = createLocationPref(storage);
    await pref.set('on');
    const answers = [noContent(), err(409, 'outside_trip_window'), err(429, 'rate_limited')];
    const { api } = client(() => answers.shift() ?? noContent());
    const errors: unknown[] = [];
    let now = Date.parse(body.recorded_at);
    const sender = createPositionSender({
      send: (planId, b) =>
        sendPosition(api, planId, b).catch((e: unknown) => {
          errors.push(e);
          throw e;
        }),
      now: () => now,
      onAccepted: () => void queryClient.invalidateQueries({ queryKey: ['today'] }),
    });
    const fix = { lat: LAT, lon: LON, accuracyM: 11.5, at: now };
    expect(await sender.offer(PLAN, fix)).toBe('accepted');
    now += 120_000;
    expect(await sender.offer(PLAN, { ...fix, at: now })).toBe('stop');
    now += 15_000;
    expect(await sender.offer('9e0b7d3e-6c2f-4a8e-8d1b-3e4f5a6b7c33', { ...fix, at: now })).toBe(
      'rate_limited',
    );

    const seen = JSON.stringify({
      queries: queryClient
        .getQueryCache()
        .getAll()
        .map((q) => q.state),
      mutations: queryClient
        .getMutationCache()
        .getAll()
        .map((m) => m.state),
      stored: storage,
      senderState: sender.store.getState(),
      errors,
    });
    for (const digits of ['43.01234', '81.27654', '0123457', '2765432']) {
      expect(seen).not.toContain(digits);
    }
  });

  it('no location module writes to storage or logs a position', () => {
    // Only storage.ts may touch a store, and it holds the choice. No module passes a fix, its
    // coordinates or a request body to console; warnings log an error's name only.
    const dir = new URL('../location/', import.meta.url);
    const files = readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !f.endsWith('.test.ts'));
    expect(files).toContain('sender.ts');
    for (const f of files) {
      const src = readFileSync(new URL(f, dir), 'utf8');
      if (f !== 'storage.ts') {
        expect(src, f).not.toMatch(/expo-secure-store|expo-file-system|AsyncStorage|localStorage/);
      }
      for (const line of src.split('\n').filter((l) => l.includes('console.'))) {
        expect(line, f).toMatch(/console\.warn\(what, error instanceof Error \? error\.name/);
      }
    }
    // The storage only ever writes the choice.
    const storage = readFileSync(new URL('storage.ts', dir), 'utf8');
    expect(storage).toMatch(/setItemAsync\(KEY, pref, OPTIONS\)/);
  });
});
