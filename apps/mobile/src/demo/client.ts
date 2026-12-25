import {
  AlertsResponse,
  DeparturesResponse,
  FeedbackRequest,
  PauseRequest,
  PlanVehicleResponse,
  Places,
  ScheduleItem,
  ScheduleItemInput,
  SettingsResponse,
  SettingsUpdate,
  SkipRequest,
  TodayResponse,
  TripVehicleRequest,
  TripVehicleResponse,
  type DemoData,
  type Skip,
} from '@busward/shared';
import type { ApiClient, AuthedRequest } from '../api/client';
import { ApiClientError } from '../api/errors';
import { parseBody, type RawResponse } from '../api/http';
import { addDays, transitToday } from '../class-entry/dates';
import { MAX_POSITION_AGE_SECS } from '../map/bus';
import { dayOffset, frameAt, shiftScheduleItem, shiftValue } from './shift';
import { applyOverlay, missedAnswer } from './today-overlay';

// The API client demo mode uses (founder decision 2026-12-01): the same interface as the real
// one (api/client.ts), answered on the phone from the bundled recording. Nothing is sent
// anywhere and no device is registered. Reads come from the frame on screen now (shift.ts).
// Writes are kept in memory for this demo only: home stops, classes, settings, pause and skips
// show on their screens; a skip and "I missed it" also change Today (today-overlay.ts). Leaving
// the demo drops them all. A "Was this alert right?" answer is checked and dropped.

export interface DemoClientDeps {
  data: DemoData;
  /** The viewer's clock, ms. */
  now: () => number;
  /** The current shift (ms); it changes when "Send test alert now" moves the demo clock. */
  shift: () => number;
  /** "Delete my data" in the demo: there is nothing on a server, so it leaves the demo. */
  onLeave: () => void;
  newId?: () => string;
}

/** A random v4 UUID; the demo's own IDs never leave the phone. */
function randomUuid(): string {
  const hex = (n: number) =>
    Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  const variant = (8 + Math.floor(Math.random() * 4)).toString(16);
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${variant}${hex(3)}-${hex(12)}`;
}

const ok = (body: unknown, status = 200): RawResponse => ({ status, body, unparsable: false });
const noContent = (): RawResponse => ({ status: 204, body: undefined, unparsable: false });
const notInDemo = (): RawResponse => ({
  status: 404,
  body: { error: { code: 'not_in_demo', message: 'Not available in the demo' } },
  unparsable: false,
});
/** Run a demo answer as the real client would: any failure is a rejected promise, never a throw. */
function attempt<T>(answer: () => T): Promise<T> {
  try {
    return Promise.resolve(answer());
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

const notFound = () => new ApiClientError('http', 'not_found', 'Not found', 404);

/** "/v1/x?a=1&b=2" → path and query values. */
function splitPath(full: string): { path: string; query: Map<string, string> } {
  const [path = '', search = ''] = full.split('?', 2);
  const query = new Map<string, string>();
  for (const pair of search.split('&')) {
    if (pair === '') continue;
    const [k = '', v = ''] = pair.split('=', 2);
    query.set(decodeURIComponent(k), decodeURIComponent(v));
  }
  return { path, query };
}

export function createDemoClient(deps: DemoClientDeps): ApiClient {
  const { data } = deps;
  const newId = deps.newId ?? randomUuid;
  const [first, ...rest] = data.frames;
  if (first === undefined) throw new Error('demo data has no frames');
  const frames = [first, ...rest] as const;

  // In-memory writes. The schedule and settings follow the demo clock until first edited.
  let places: Places = data.places;
  let schedule: ScheduleItem[] | null = null;
  let settings: SettingsResponse | null = null;
  let skips: Skip[] = [];
  const skippedPlans = new Set<string>();
  const missedPlans = new Set<string>();

  const days = () => dayOffset(data.anchor, deps.shift());
  const frame = () => frameAt(frames, deps.shift(), deps.now());
  const shifted = (value: unknown) => shiftValue(value, deps.shift(), days());

  const scheduleNow = (): ScheduleItem[] =>
    schedule ?? data.schedule.items.map((i) => shiftScheduleItem(i, data.anchor, deps.shift()));
  const settingsNow = (): SettingsResponse => {
    if (settings !== null) return settings;
    const until = data.settings.paused_until;
    return { ...data.settings, paused_until: until === null ? null : addDays(until, days()) };
  };

  function today(): TodayResponse {
    const recorded = TodayResponse.parse(shifted(frame().today));
    const date = transitToday(new Date(deps.now()));
    return applyOverlay({ ...recorded, date }, { skippedPlans, missedPlans, skips });
  }

  function commute(planId: string) {
    const c = today().commutes.find((x) => x.id === planId);
    if (c === undefined) throw notFound();
    return c;
  }

  function departures(stopId: string): DeparturesResponse {
    const recorded = frame().departures[stopId];
    if (recorded !== undefined) return DeparturesResponse.parse(shifted(recorded));
    // A stop the recording has no answer for: no buses, and no claim to live data (§5.5).
    return {
      stop_id: stopId,
      as_of: new Date(deps.now()).toISOString(),
      realtime: 'unavailable',
      realtime_as_of: null,
      departures: [],
    };
  }

  function alerts(routes: readonly string[]): AlertsResponse {
    const all = AlertsResponse.parse(shifted(frame().alerts));
    return {
      ...all,
      alerts: all.alerts.filter((a) => a.route_ids.some((r) => routes.includes(r))),
    };
  }

  /** A bus's route and, while the recording runs, where LTC had it (§4.1: no position after 120 s). */
  function tripVehicle(tripId: string): TripVehicleResponse {
    const base = data.trips[tripId];
    if (base === undefined) throw notFound();
    const f = frame();
    const live = f.vehicles[tripId];
    const ageSecs = Math.floor((deps.now() - Date.parse(f.at) - deps.shift()) / 1000);
    if (live === undefined || ageSecs > MAX_POSITION_AGE_SECS) {
      return TripVehicleResponse.parse(shifted(base));
    }
    // The position is older by the time since its frame, so "updated … ago" stays true.
    const vehicle =
      live.vehicle === null
        ? null
        : { ...live.vehicle, age_seconds: live.vehicle.age_seconds + Math.max(0, ageSecs) };
    return TripVehicleResponse.parse(shifted({ ...live, vehicle, trip: base.trip }));
  }

  /** "Where's my bus": the bus to campus Today shows now, so the backup after "I missed it". */
  function planVehicle(planId: string): PlanVehicleResponse {
    const c = commute(planId);
    const leg = (c.monitor?.primary ?? c.primary)?.legs[0];
    if (c.kind !== 'outbound' || leg === undefined) throw notFound();
    return PlanVehicleResponse.parse({ plan_id: planId, ...tripVehicle(leg.trip_id) });
  }

  const sameSkip = (a: Skip, b: Skip) => a.date === b.date && a.item_id === b.item_id;
  function addSkip(skip: Skip): void {
    if (!skips.some((s) => sameSkip(s, skip))) skips = [...skips, skip];
  }

  function request(r: AuthedRequest): RawResponse {
    const { path, query } = splitPath(r.path);
    const route = `${r.method} ${path}`;
    const plan = /^GET \/v1\/plans\/([^/]+)\/vehicle$/.exec(route)?.[1];
    if (plan !== undefined) return ok(planVehicle(decodeURIComponent(plan)));
    switch (route) {
      case 'GET /v1/departures':
        return ok(departures(query.get('stop_id') ?? ''));
      case 'GET /v1/alerts':
        return ok(alerts((query.get('routes') ?? '').split(',')));
      case 'POST /v1/trips/vehicle':
        return ok(tripVehicle(parseBody(TripVehicleRequest, r.body).trip_id));
      case 'GET /v1/skips':
        return ok({ skips });
      case 'POST /v1/skips': {
        const parsed = parseBody(SkipRequest, r.body);
        const skip = { date: parsed.date, item_id: parsed.item_id ?? null };
        const existed = skips.some((s) => sameSkip(s, skip));
        addSkip(skip);
        return ok(skip, existed ? 200 : 201);
      }
      case 'DELETE /v1/skips': {
        const parsed = parseBody(SkipRequest, r.body);
        const skip = { date: parsed.date, item_id: parsed.item_id ?? null };
        skips = skips.filter((s) => !sameSkip(s, skip));
        return noContent();
      }
      case 'POST /v1/pause': {
        const { until } = parseBody(PauseRequest, r.body);
        settings = { ...settingsNow(), paused_until: until };
        return ok(settings);
      }
      case 'POST /v1/feedback':
        // Checked as the server would, then dropped: a demo answer is not real feedback.
        parseBody(FeedbackRequest, r.body);
        return noContent();
      default:
        // Export and anything else: there is nothing on a server to answer with.
        return notInDemo();
    }
  }

  return {
    putPushToken: () => attempt(() => undefined),
    getPlaces: () => attempt(() => places),
    putPlaces: (body) =>
      attempt(() => {
        places = parseBody(Places, body);
        return places;
      }),
    getScheduleItems: () => attempt(() => ({ items: scheduleNow() })),
    createScheduleItem: (body) =>
      attempt(() => {
        const item = ScheduleItem.parse({ ...parseBody(ScheduleItemInput, body), id: newId() });
        schedule = [...scheduleNow(), item];
        return item;
      }),
    updateScheduleItem: (id, body) =>
      attempt(() => {
        const current = scheduleNow();
        if (!current.some((i) => i.id === id)) throw notFound();
        const item = ScheduleItem.parse({ ...parseBody(ScheduleItemInput, body), id });
        schedule = current.map((i) => (i.id === id ? item : i));
        return item;
      }),
    deleteScheduleItem: (id) =>
      attempt(() => {
        schedule = scheduleNow().filter((i) => i.id !== id);
      }),
    getSettings: () => attempt(settingsNow),
    putSettings: (body) =>
      attempt(() => {
        settings = { ...parseBody(SettingsUpdate, body), paused_until: settingsNow().paused_until };
        return settings;
      }),
    getStops: () => attempt(() => data.stops),
    getToday: () => attempt(today),
    reportMissed: (planId) =>
      attempt(() => {
        if (commute(planId).kind === 'outbound') missedPlans.add(planId);
        const after = missedAnswer(commute(planId));
        return {
          id: planId,
          state: after.state,
          leave_at: after.leave_at ?? new Date(deps.now()).toISOString(),
        };
      }),
    skipPlan: (planId) =>
      attempt(() => {
        const c = commute(planId);
        // As the server does: an outbound skip skips that class today; a return is its own.
        const added = c.kind === 'outbound' ? [{ date: today().date, item_id: c.item_id }] : [];
        added.forEach(addSkip);
        if (c.kind === 'return') skippedPlans.add(planId);
        return { id: planId, state: 'SKIPPED' as const, skips: added };
      }),
    deleteDevice: () =>
      attempt(() => {
        deps.onLeave();
      }),
    request: (r) => attempt(() => request(r)),
  };
}
