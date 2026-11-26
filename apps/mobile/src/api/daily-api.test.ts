import { describe, expect, it } from 'vitest';
import { createApiClient } from './client';
import { ApiClientError } from './errors';
import { addSkip, getSkips, removeSkip } from './schedule';
import { exportMyData, pause } from './settings-api';
import { memorySecretStore } from './secret-store';
import { getAlerts, getDepartures } from './stops';
import { BASE, fakeServer, json, noContent, type Call } from './testing';

const ITEM = '0b9c6f0e-1c1a-4d38-9a49-2a3c2b1f7e10';
const settings = {
  arrive_buffer_min: 10,
  heads_up_min: 10,
  home_gap_min: 180,
  quiet_hours: null,
  show_class_names: false,
};

function setup(routes: (call: Call) => Response) {
  const server = fakeServer(routes);
  const client = createApiClient({
    baseUrl: BASE,
    fetch: server.fetch,
    secretStore: memorySecretStore(),
    device: { platform: 'ios', app_version: '0.1.0' },
  });
  const sent = () => server.calls.filter((c) => c.path !== '/v1/devices');
  return { client, server, sent };
}

async function rejection(promise: Promise<unknown>): Promise<ApiClientError> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof ApiClientError) return err;
    throw err;
  }
  throw new Error('expected the call to fail');
}

describe('skips (§2.4 item 8)', () => {
  it('lists, adds and removes with the device secret, the skip in the body, nothing in the URL', async () => {
    const { client, sent } = setup((call) => {
      if (call.method === 'GET')
        return json(200, { skips: [{ date: '2026-12-01', item_id: null }] });
      if (call.method === 'POST') return json(201, call.body);
      return noContent();
    });
    expect(await getSkips(client)).toEqual({ skips: [{ date: '2026-12-01', item_id: null }] });
    expect(await addSkip(client, { date: '2026-12-01', item_id: ITEM })).toEqual({
      date: '2026-12-01',
      item_id: ITEM,
    });
    await removeSkip(client, { date: '2026-12-01' });
    expect(sent().map((c) => [c.method, c.path, c.body])).toEqual([
      ['GET', '/v1/skips', undefined],
      ['POST', '/v1/skips', { date: '2026-12-01', item_id: ITEM }],
      // Omitted item_id is sent as null: the whole day.
      ['DELETE', '/v1/skips', { date: '2026-12-01', item_id: null }],
    ]);
    expect(sent().every((c) => c.authorization?.startsWith('Bearer ') === true)).toBe(true);
  });

  it('sends nothing for a malformed skip', async () => {
    const { client, sent } = setup(() => noContent());
    const err = await rejection(addSkip(client, { date: 'tomorrow', item_id: null }));
    expect(err.kind).toBe('invalid_request');
    expect(sent()).toEqual([]);
  });

  it('reports a missing skip on undo as the server’s 404', async () => {
    const { client } = setup(() =>
      json(404, { error: { code: 'not_found', message: 'Skip not found' } }),
    );
    const err = await rejection(removeSkip(client, { date: '2026-12-01', item_id: ITEM }));
    expect([err.kind, err.code, err.status]).toEqual(['http', 'not_found', 404]);
  });
});

describe('pause', () => {
  it('posts the date, or null to resume, and returns the new settings', async () => {
    const { client, sent } = setup((call) =>
      json(200, { ...settings, paused_until: (call.body as { until: string | null }).until }),
    );
    expect((await pause(client, '2026-12-05')).paused_until).toBe('2026-12-05');
    expect((await pause(client, null)).paused_until).toBeNull();
    expect(sent().map((c) => [c.method, c.path, c.body])).toEqual([
      ['POST', '/v1/pause', { until: '2026-12-05' }],
      ['POST', '/v1/pause', { until: null }],
    ]);
  });
});

describe('departures and alerts', () => {
  const departures = {
    stop_id: 'A 1',
    as_of: '2026-11-26T13:30:00Z',
    realtime: 'unavailable',
    realtime_as_of: null,
    departures: [],
  };

  it('encodes the stop ID in the query', async () => {
    const { client, sent } = setup(() => json(200, departures));
    await getDepartures(client, 'A 1');
    expect(sent()[0]?.path).toBe('/v1/departures?stop_id=A%201');
  });

  it('rejects an answer that does not match the schema', async () => {
    const { client } = setup(() => json(200, { ...departures, realtime: 'maybe' }));
    expect((await rejection(getDepartures(client, 'A 1'))).kind).toBe('bad_response');
  });

  it('asks alerts for the routes joined by commas', async () => {
    const { client, sent } = setup(() => json(200, { as_of: '1764163800', alerts: [] }));
    await getAlerts(client, ['02', '102']);
    expect(sent()[0]?.path).toBe('/v1/alerts?routes=02,102');
  });

  it('keeps "alerts unavailable" (503) apart from "no alerts"', async () => {
    const { client } = setup(() =>
      json(503, { error: { code: 'alerts_unavailable', message: 'not yet' } }),
    );
    const err = await rejection(getAlerts(client, ['02']));
    expect([err.code, err.status]).toEqual(['alerts_unavailable', 503]);
  });

  it('sends nothing for route lists the server would refuse', async () => {
    const { client, sent } = setup(() => json(200, { as_of: '1', alerts: [] }));
    for (const routes of [[], ['a,b'], ['x y'], Array.from({ length: 21 }, (_, i) => String(i))]) {
      expect((await rejection(getAlerts(client, routes))).kind).toBe('invalid_request');
    }
    expect(sent()).toEqual([]);
  });
});

describe('export (§9 user control)', () => {
  it('gets everything held for the device and checks its shape', async () => {
    const body = {
      exported_at: '2026-11-26T13:30:00Z',
      device: {
        id: ITEM,
        platform: 'ios',
        push_token: null,
        app_version: '0.1.0',
        created_at: '2026-11-20T13:30:00Z',
        last_seen_at: '2026-11-26T13:30:00Z',
      },
      settings: { ...settings, paused_until: null },
      places: [],
      schedule_items: [],
      skips: [],
      commute_plans: [],
      notification_log: [],
      feedback: [],
    };
    const { client, sent } = setup(() => json(200, body));
    expect(await exportMyData(client)).toEqual(body);
    expect(sent()[0]?.path).toBe('/v1/devices/me/export');
  });
});
