// Demo data for the app's on-device demo mode (CLAUDE.md §2.4 #13, §12.1; DECISIONS 2026-12-01).
// Runs the real server in-process over a real captured LTC fixture with a fake clock: creates a
// device through the API, plans the day with the real planner, then for each poll of the capture
// runs one live-monitor tick and records what the API answers and what would have been pushed.
// The caller supplies an empty, migrated database and the real current time (`generatedAt`,
// the only real-clock read). Output IDs are remapped (serialize.ts) so a re-run is identical.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { indexLive, type LiveIndex } from '@busward/gtfs/live';
import { decodeAlerts, type AlertsFeed } from '@busward/gtfs/rt-alerts';
import { decodeVehiclePositions, type VehiclePositionsFeed } from '@busward/gtfs/rt-vehicles';
import {
  AlertsResponse,
  CreateDeviceResponse,
  DemoData,
  DemoMessage,
  DemoVehicle,
  DeparturesResponse,
  PlacesResponse,
  ScheduleItemsResponse,
  SettingsResponse,
  StopsResponse,
  TodayResponse,
  TripVehicleResponse,
  transitDate,
  type DemoFrame,
  type ScheduleItemInput,
  type SettingsUpdate,
  type TodayOption,
} from '@busward/shared';
import { buildApp } from '../app.ts';
import { createMonitor } from '../engine/monitor-loop.ts';
import { planDevice } from '../engine/plan-device.ts';
import { liveAt, loadSnapshots, pollsFrom, type Poll } from '../engine/replay.ts';
import { createTimetables } from '../engine/timetables.ts';
import { sha256 } from '../feeds/capture.ts';
import { loadStaticFeed } from '../feeds/static-loader.ts';
import { dbArchive } from '../feeds/static-refresh.ts';
import type { ExpoPushClient } from '../notify/expo-push.ts';
import { createNotifier, LEAVE_NOW_CATEGORY } from '../notify/notifier.ts';
import { createCampusStops } from '../engine/campus-stops.ts';

/** The fixture set, relative to data/fixtures. */
export const DEMO_FIXTURE = 'ltc/2026-11-30';
export const FIXTURES_DIR = new URL('../../../../data/fixtures', import.meta.url).pathname;
/** Where the app bundles the data (the app side owns the rest of apps/mobile/src/demo). */
export const DEMO_DATA_FILE = new URL('../../../mobile/src/demo/demo-data.json', import.meta.url)
  .pathname;

/**
 * The demo student (demo-only values). Same commute as the "on time" matched replay: real
 * route 02 trip 2314261 from Dundas at Adelaide WB, Monday 2026-11-30, class 19:40 Toronto.
 */
export const DEMO_PLACE = { stop_id: 'DUNDADE2', walk_minutes: 10, label: 'Home' };
export const DEMO_CLASS = {
  label: 'Demo class',
  building_code: 'NSC',
  room: null,
  weekdays: [1],
  start_secs: 19 * 3600 + 40 * 60,
  end_secs: 20 * 3600 + 30 * 60,
  first_date: '2026-11-30',
  last_date: '2026-11-30',
} satisfies ScheduleItemInput;
export const DEMO_SETTINGS: SettingsUpdate = {
  arrive_buffer_min: 10,
  heads_up_min: 10,
  home_gap_min: 180,
  quiet_hours: null,
  show_class_names: false,
};
/** A well-formed token so the notifier sends; never written to the output. */
const DEMO_PUSH_TOKEN = 'ExponentPushToken[demo-generate]';

export interface GenerateInput {
  /** An empty database with every migration applied. */
  pool: pg.Pool;
  /** The real current time, for `source.generated_at`. */
  generatedAt: Temporal.Instant;
  fixture?: string;
}

export interface GenerateResult {
  /** The document with the server's own (random) IDs; serialize.ts remaps them. */
  data: DemoData;
  /** The device secret and id the server issued, so tests can prove neither is in the output. */
  secret: string;
  deviceId: string;
}

const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };

export async function generateDemo(input: GenerateInput): Promise<GenerateResult> {
  const { pool } = input;
  const fixture = input.fixture ?? DEMO_FIXTURE;
  const dir = join(FIXTURES_DIR, fixture);
  const snapshots = await loadSnapshots(dir);
  const polls = pollsFrom(snapshots);
  const vehiclesByName = new Map<string, VehiclePositionsFeed>();
  const alertsByName = new Map<string, AlertsFeed>();
  for (const s of snapshots) {
    const bytes = new Uint8Array(await readFile(join(dir, 'rt', s.name, 'alerts.pb')));
    alertsByName.set(s.name, decodeAlerts(bytes));
    const vehicles = await readFile(join(dir, 'rt', s.name, 'vehiclePositions.pb'));
    vehiclesByName.set(s.name, decodeVehiclePositions(new Uint8Array(vehicles)));
  }
  const first = polls[0];
  if (first === undefined) throw new Error('demo: no polls');

  let now = first.now;
  const clock = () => now;
  let poll: Poll = first;
  let live: LiveIndex = liveAt(first, indexLive);

  await loadStatic(pool, new Uint8Array(await readFile(join(dir, 'static.zip'))), first.now);
  const timetables = createTimetables(pool);
  const campusStops = createCampusStops();
  const pushed: DemoMessage[] = [];
  const notifier = createNotifier({ pool, push: recordingPush(clock, pushed), clock, log: silent });
  const monitor = createMonitor({
    pool,
    timetables,
    campusStops,
    notifier,
    clock,
    live: () => live,
    log: silent,
  });
  const app = buildApp({
    pool,
    clock,
    timetables,
    campusStops,
    currentAlerts: () =>
      poll.snapshot === null ? null : (alertsByName.get(poll.snapshot.name) ?? null),
    currentTripUpdates: () => poll.snapshot?.feed ?? null,
    currentVehiclePositions: () =>
      poll.snapshot === null ? null : (vehiclesByName.get(poll.snapshot.name) ?? null),
    checkDatabase: () => Promise.resolve(true),
    staticFeedVersion: () => Promise.resolve(null),
    realtimeFeedAgeSeconds: () => null,
    feedHealth: () => Promise.reject(new Error('feed health is not used here')),
    monitor: { missed: (d, p) => monitor.missed(d, p) },
  });

  try {
    const created = await app.inject({
      method: 'POST',
      url: '/v1/devices',
      payload: { platform: 'ios', app_version: '1.0.0' },
    });
    const device = CreateDeviceResponse.parse(json(created, 201));
    const api = client(app, device.secret);

    await api.send(
      'PUT',
      '/v1/devices/me/push-token',
      { push_token: DEMO_PUSH_TOKEN, platform: 'ios' },
      204,
    );
    await api.send('PUT', '/v1/settings', DEMO_SETTINGS, 200);
    await api.send('PUT', '/v1/places', { places: [DEMO_PLACE] }, 200);
    await api.send('POST', '/v1/schedule-items', DEMO_CLASS, 201);
    const planned = await planDevice(
      { pool, timetables, campusStops, clock },
      device.device_id,
      transitDate(now),
    );
    if (planned.status !== 'planned') throw new Error(`demo: planning gave ${planned.status}`);

    const plan = TodayResponse.parse(await api.get('/v1/today')).commutes.find(
      (c) => c.kind === 'outbound',
    );
    if (plan?.state !== 'PLANNED' || plan.primary === null)
      throw new Error('demo: no planned outbound commute');
    if (plan.backup === null) throw new Error('demo: the commute has no backup bus');
    const options = [plan.primary, plan.backup.option];
    const legs = options.flatMap((o) => o.legs);
    const homeStop = plan.primary.legs[0]?.from_stop_id;
    const campusStop = plan.primary.legs.at(-1)?.to_stop_id;
    if (homeStop === undefined || campusStop === undefined)
      throw new Error('demo: plan has no legs');
    const usedStops = new Set(legs.flatMap((l) => [l.from_stop_id, l.to_stop_id]));
    const tripVehicle = async (l: TodayOption['legs'][number]) =>
      TripVehicleResponse.parse(
        await api.post('/v1/trips/vehicle', {
          trip_id: l.trip_id,
          service_date: l.service_date,
          from_stop_id: l.from_stop_id,
          to_stop_id: l.to_stop_id,
        }),
      );
    // The map shows an option's first bus only (apps/mobile/src/map/next-trip.ts).
    const firstLegs = (of: readonly TodayOption[]) => of.flatMap((o) => o.legs.slice(0, 1));
    const routes = [...new Set(legs.map((l) => l.route_id))].sort();

    const frames: DemoFrame[] = [];
    for (const p of polls) {
      now = p.now;
      poll = p;
      live = liveAt(p, indexLive);
      const tick = await monitor.tick();
      if (tick.errors > 0 || tick.conflicts > 0)
        throw new Error(`demo: monitor tick at ${now.toString()} failed`);
      const departures: DemoFrame['departures'] = {};
      for (const stop of [homeStop, campusStop]) {
        departures[stop] = DeparturesResponse.parse(
          await api.get(`/v1/departures?stop_id=${stop}`),
        );
      }
      const vehicles: DemoFrame['vehicles'] = {};
      for (const leg of firstLegs(options)) {
        const bus = DemoVehicle.parse(await tripVehicle(leg)); // the route goes in `trips`
        vehicles[leg.trip_id] = bus;
        // "Where's my bus" names every stop on the bus's way.
        for (const st of bus.progress?.stops ?? []) usedStops.add(st.stop_id);
      }
      frames.push({
        at: now.toString(),
        today: TodayResponse.parse(await api.get('/v1/today')),
        departures,
        alerts: AlertsResponse.parse(await api.get(`/v1/alerts?routes=${routes.join(',')}`)),
        vehicles,
      });
    }

    // With no feed: what the map says once the recording is over, and for the buses home.
    poll = { ...poll, snapshot: null };
    const home = (frames.at(-1)?.today.commutes ?? []).filter((c) => c.kind === 'return');
    const homeOptions = home.flatMap((c) => [...c.next, ...(c.last_bus ? [c.last_bus] : [])]);
    const trips: DemoData['trips'] = {};
    for (const leg of firstLegs([...options, ...homeOptions])) {
      trips[leg.trip_id] = await tripVehicle(leg);
    }

    const allStops = StopsResponse.parse(await api.get('/v1/stops'));
    const data = DemoData.parse({
      version: 3,
      source: {
        fixture,
        captured_at: (snapshots[0]?.feed.timestamp ?? first.now).toString(),
        generated_at: input.generatedAt.toString(),
      },
      anchor: frames[0]?.at,
      places: PlacesResponse.parse(await api.get('/v1/places')),
      schedule: ScheduleItemsResponse.parse(await api.get('/v1/schedule-items')),
      settings: SettingsResponse.parse(await api.get('/v1/settings')),
      stops: { ...allStops, stops: allStops.stops.filter((s) => usedStops.has(s.stop_id)) },
      trips,
      frames,
      messages: pushed,
    });
    return { data, secret: device.secret, deviceId: device.device_id };
  } finally {
    await app.close();
  }
}

/** Load the fixture's static zip as the daily refresh would: the version row plus its archive. */
async function loadStatic(pool: pg.Pool, zip: Uint8Array, at: Temporal.Instant): Promise<void> {
  const db = await pool.connect();
  try {
    await loadStaticFeed(db, zip, () => at);
  } finally {
    db.release();
  }
  await dbArchive(pool).put(sha256(zip), zip, { fetchedAt: at.toString(), lastModified: null });
}

/** A push client that records each message as the lock screen would show it, at the clock time. */
function recordingPush(clock: () => Temporal.Instant, out: DemoMessage[]): ExpoPushClient {
  return {
    send(messages) {
      return Promise.resolve(
        messages.map((m, i) => {
          // Throws on a kind the demo does not model (a trip-home digest, say).
          const kind = DemoMessage.shape.kind.parse(m.data?.kind);
          out.push({
            at: clock().toString(),
            kind,
            title: m.title,
            body: m.body,
            plan_id: DemoMessage.shape.plan_id.parse(m.data?.plan_id),
            missed_action: m.categoryId === LEAVE_NOW_CATEGORY,
          });
          return { status: 'ok' as const, id: `demo-${String(out.length)}-${String(i)}` };
        }),
      );
    },
    getReceipts: () => Promise.resolve(new Map()),
  };
}

interface Reply {
  statusCode: number;
  body: string;
  json: () => unknown;
}

function expectStatus(res: Reply, status: number): Reply {
  if (res.statusCode !== status) {
    throw new Error(
      `demo: expected HTTP ${String(status)}, got ${String(res.statusCode)}: ${res.body}`,
    );
  }
  return res;
}

const json = (res: Reply, status: number): unknown => expectStatus(res, status).json();

function client(app: FastifyInstance, secret: string) {
  const headers = { authorization: `Bearer ${secret}` };
  return {
    async get(url: string): Promise<unknown> {
      return json(await app.inject({ method: 'GET', url, headers }), 200);
    },
    async post(url: string, payload: object): Promise<unknown> {
      return json(await app.inject({ method: 'POST', url, headers, payload }), 200);
    },
    async send(
      method: 'PUT' | 'POST',
      url: string,
      payload: object,
      status: number,
    ): Promise<void> {
      expectStatus(await app.inject({ method, url, headers, payload }), status);
    },
  };
}
