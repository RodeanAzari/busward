import { describe, expect, it } from 'vitest';
import { monitorOf, outbound, PLAN_ID, returnTrip, todayResponse } from '../today/fixtures';
import { createApiClient } from './client';
import { memorySecretStore } from './secret-store';
import { getSkips } from './schedule';
import { exportMyData } from './settings-api';
import { getAlerts, getDepartures } from './stops';
import { BASE, fakeServer, json, type Call } from './testing';

// CLAUDE.md §7.2: "additive changes only within /v1". A newer server may add a field to any
// answer, at any depth; an app build already in students' hands must still accept the answer
// and simply ignore the field (OPEN_QUESTIONS Q30). Each answer below is sent with an extra
// field on every object in it, and must parse to exactly what it parses to without them.

const ITEM_ID = '0b9c6f0e-1c1a-4d38-9a49-2a3c2b1f7e10';
const DEVICE_ID = '6d2b1f0e-1c1a-4d38-9a49-2a3c2b1f7e10';

/** `value` with a field no schema knows added to every object, however deeply nested. */
function withExtraFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withExtraFields);
  if (value !== null && typeof value === 'object') {
    const copy = Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, withExtraFields(v)] as const),
    );
    return { ...copy, added_by_a_newer_server: { nested: [1, 'two'] } };
  }
  return value;
}

const settings = {
  arrive_buffer_min: 10,
  heads_up_min: 10,
  home_gap_min: 180,
  quiet_hours: { start_secs: 22 * 3600, end_secs: 7 * 3600 },
  show_class_names: false,
  paused_until: null,
};

const scheduleItem = {
  id: ITEM_ID,
  label: 'CS 1027',
  building_code: 'MC',
  room: '110',
  weekdays: [1, 3],
  start_secs: 9.5 * 3600,
  end_secs: 10.5 * 3600,
  first_date: '2027-01-06',
  last_date: '2027-04-07',
  interval_weeks: 1,
  exdates: [],
  kind: 'class',
};

const skip = { date: '2026-11-27', item_id: ITEM_ID };

/** Every answer the app parses, by path, in a shape the current server sends. */
const answers: Record<string, unknown> = {
  'GET /v1/places': { places: [{ stop_id: 'RICHCHE2', walk_minutes: 4, label: null }] },
  'GET /v1/settings': settings,
  'GET /v1/schedule-items': { items: [scheduleItem] },
  'POST /v1/schedule-items': scheduleItem,
  'GET /v1/stops': {
    feed_version: 'v1',
    stops: [
      { stop_id: 'RICHCHE2', code: '1234', name: 'Richmond at Cheapside', lat: 43, lon: -81 },
    ],
  },
  'GET /v1/today': todayResponse([outbound({ monitor: monitorOf() }), returnTrip()]),
  [`POST /v1/plans/${PLAN_ID}/missed`]: {
    id: PLAN_ID,
    state: 'REPLANNED',
    leave_at: '2026-11-26T13:47:00Z',
  },
  [`POST /v1/plans/${PLAN_ID}/skip`]: { id: PLAN_ID, state: 'SKIPPED', skips: [skip] },
  'GET /v1/skips': { skips: [skip] },
  'GET /v1/departures?stop_id=RICHCHE2': {
    stop_id: 'RICHCHE2',
    as_of: '2026-11-26T13:30:00Z',
    realtime: 'live',
    realtime_as_of: '2026-11-26T13:29:45Z',
    departures: [
      {
        trip_id: '2314125',
        route_id: '02',
        route_short_name: '2',
        headsign: 'Natural Science',
        service_date: '2026-11-26',
        scheduled_at: '2026-11-26T13:49:00Z',
        expected_at: '2026-11-26T13:51:00Z',
        time_source: 'live',
        status: 'on_time',
        delay_minutes: 2,
        reliability: { late_share: 0.2, weekdays: 14 },
      },
    ],
  },
  'GET /v1/alerts?routes=02': {
    as_of: '2026-11-26T13:30:00Z',
    alerts: [
      {
        id: 'a1',
        header: 'Detour',
        description: 'Route 2 detour',
        cause: 'CONSTRUCTION',
        effect: 'DETOUR',
        severity: 'WARNING',
        starts_at: null,
        ends_at: null,
        route_ids: ['02'],
        stop_ids: [],
      },
    ],
  },
  'GET /v1/devices/me/export': {
    exported_at: '2026-11-26T13:30:00Z',
    device: {
      id: DEVICE_ID,
      platform: 'ios',
      push_token: null,
      app_version: '0.1.0',
      created_at: '2026-11-20T13:30:00Z',
      last_seen_at: '2026-11-26T13:30:00Z',
    },
    settings,
    places: [{ stop_id: 'RICHCHE2', walk_minutes: 4, label: null }],
    schedule_items: [scheduleItem],
    skips: [skip],
    commute_plans: [],
    notification_log: [],
    feedback: [],
  },
};

const key = (c: Call) => `${c.method} ${c.path}`;

/** A server that answers every route from `answers`, each object carrying an extra field. */
function newerServer(extra: boolean) {
  const server = fakeServer((call) => {
    const body = answers[key(call)];
    if (body === undefined) throw new Error(`no answer for ${key(call)}`);
    return json(
      call.method === 'POST' && call.path.endsWith('items') ? 201 : 200,
      extra ? withExtraFields(body) : body,
    );
  });
  // Device registration is answered by fakeServer itself; give it an extra field too.
  const fetch: typeof server.fetch = async (url, init) => {
    const response = await server.fetch(url, init);
    if (!extra || !url.endsWith('/v1/devices')) return response;
    return json(response.status, withExtraFields(await response.json()));
  };
  const client = createApiClient({
    baseUrl: BASE,
    fetch,
    secretStore: memorySecretStore(),
    device: { platform: 'ios', app_version: '0.1.0' },
  });
  return { server, client };
}

/** Call every response-parsing method of the app's API client. */
async function callEverything(client: ReturnType<typeof createApiClient>) {
  return {
    places: await client.getPlaces(),
    settings: await client.getSettings(),
    items: await client.getScheduleItems(),
    created: await client.createScheduleItem({
      label: 'CS 1027',
      building_code: 'MC',
      room: '110',
      weekdays: [1, 3],
      start_secs: 9.5 * 3600,
      end_secs: 10.5 * 3600,
      first_date: '2027-01-06',
      last_date: '2027-04-07',
    }),
    stops: await client.getStops(),
    today: await client.getToday(),
    missed: await client.reportMissed(PLAN_ID),
    skipped: await client.skipPlan(PLAN_ID),
    skips: await getSkips(client),
    departures: await getDepartures(client, 'RICHCHE2'),
    alerts: await getAlerts(client, ['02']),
    exported: await exportMyData(client),
  };
}

describe('answers from a newer server (§7.2 additive changes, Q30)', () => {
  it('accepts an extra field on every object of every answer, and ignores it', async () => {
    const plain = await callEverything(newerServer(false).client);
    const { client, server } = newerServer(true);
    const withExtras = await callEverything(client);

    expect(withExtras).toEqual(plain);
    expect(JSON.stringify(withExtras)).not.toContain('added_by_a_newer_server');
    // Every route was asked once, so no answer was skipped.
    expect(new Set(server.calls.map(key))).toEqual(
      new Set(['POST /v1/devices', ...Object.keys(answers)]),
    );
  });

  it('reads the error code from an error body with an extra field', async () => {
    const server = fakeServer(() =>
      json(409, withExtraFields({ error: { code: 'too_late', message: 'started' } })),
    );
    const client = createApiClient({
      baseUrl: BASE,
      fetch: server.fetch,
      secretStore: memorySecretStore(),
      device: { platform: 'ios', app_version: '0.1.0' },
    });
    await expect(client.skipPlan(PLAN_ID)).rejects.toMatchObject({
      kind: 'http',
      code: 'too_late',
    });
  });

  it('still rejects an answer whose known fields break the schema', async () => {
    const server = fakeServer(() => json(200, withExtraFields({ places: [{ stop_id: '' }] })));
    const client = createApiClient({
      baseUrl: BASE,
      fetch: server.fetch,
      secretStore: memorySecretStore(),
      device: { platform: 'ios', app_version: '0.1.0' },
    });
    await expect(client.getPlaces()).rejects.toMatchObject({ kind: 'bad_response' });
  });
});
