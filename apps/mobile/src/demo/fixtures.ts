import { DemoData } from '@busward/shared';
import {
  CAMPUS,
  DATE,
  HOME,
  item,
  monitorOf,
  outbound,
  PLAN_ID,
  returnTrip,
  todayResponse,
} from '../today/fixtures';

// Test data for src/demo: a small recording in the bundle's own shape, built from the Today
// fixtures (Thursday 2026-11-26, EST: Toronto = UTC−5). Parsed with DemoData, so a fixture the
// generator could never produce fails here. The recording starts at 8:20 Toronto; the heads-up
// goes at 8:22 and "leave now" at 8:32 for the 8:40 Route 2 (backup 8:55, class 9:30).

export const ANCHOR = `${DATE}T13:20:00Z`;
export const FRAME_ATS = [ANCHOR, `${DATE}T13:22:00Z`, `${DATE}T13:32:00Z`] as const;
export const OTHER_STOP = 'RICHKIN2';

export const LEAVE_NOW = {
  at: `${DATE}T13:32:00Z`,
  kind: 'leave_now',
  title: 'Leave now',
  body: 'Route 2 in 8 min from Adelaide at Oxford · scheduled time, no live data · backup 8:55 (on time)',
  plan_id: PLAN_ID,
  missed_action: true,
} as const;

export const HEADS_UP = {
  at: `${DATE}T13:22:00Z`,
  kind: 'heads_up',
  title: 'Leave in 10 min',
  body: 'Route 2 at 8:40 from Adelaide at Oxford · scheduled time, no live data · arrive NS 9:05',
  plan_id: PLAN_ID,
  missed_action: false,
} as const;

const departures = {
  stop_id: HOME,
  as_of: `${DATE}T13:20:00Z`,
  realtime: 'live',
  realtime_as_of: `${DATE}T13:19:45Z`,
  departures: [
    {
      trip_id: '2314125',
      route_id: '02',
      route_short_name: '2',
      headsign: 'Natural Science',
      service_date: DATE,
      scheduled_at: `${DATE}T13:40:00Z`,
      expected_at: `${DATE}T13:41:00Z`,
      time_source: 'live',
      status: 'on_time',
      delay_minutes: 1,
    },
  ],
};

const alerts = {
  as_of: `${DATE}T13:19:30Z`,
  alerts: [
    {
      id: 'a1',
      header: 'Detour on Richmond',
      description: 'Buses detour via Wharncliffe.',
      cause: 'CONSTRUCTION',
      effect: 'DETOUR',
      severity: 'WARNING',
      starts_at: `${DATE}T11:00:00Z`,
      ends_at: null,
      route_ids: ['02'],
      stop_ids: [],
    },
    {
      id: 'a2',
      header: 'Stop closed',
      description: 'Use the stop across the street.',
      cause: 'OTHER_CAUSE',
      effect: 'NO_SERVICE',
      severity: 'INFO',
      starts_at: null,
      ends_at: null,
      route_ids: ['99'],
      stop_ids: [OTHER_STOP],
    },
  ],
};

/** The trips of today/fixtures.ts `primary` and `backup`. */
export const BUS = '2314125';
export const BACKUP_BUS = '2314126';
const departs = (live: boolean) => ({
  at: `${DATE}T13:40:00Z`,
  scheduled_at: `${DATE}T13:40:00Z`,
  live,
});

/** The bus 10 s old at the frame, 3 stops away. */
const liveBus = (at: string) => ({
  as_of: at,
  vehicle: {
    lat: 43.0,
    lon: -81.19,
    bearing: null,
    recorded_at: at,
    age_seconds: 10,
    status: 'on_this_trip',
  },
  reason: null,
  progress: {
    boarding: 'upcoming',
    departure: departs(true),
    stops_away: 3,
    next_stop_id: 'RICHKIN2',
    stops: null,
  },
});

/** A bus as the server answers with no live feed: route and timetable only. */
const route = (tripId: string) => ({
  as_of: ANCHOR,
  trip: {
    trip_id: tripId,
    route_id: '02',
    route_short_name: '2',
    service_date: DATE,
    from_stop_id: HOME,
    to_stop_id: CAMPUS,
    path: [
      { stop_id: HOME, lat: 43.0, lon: -81.2 },
      { stop_id: CAMPUS, lat: 43.01, lon: -81.27 },
    ],
    shape: null,
  },
  vehicle: null,
  reason: 'feed_unavailable',
  progress: {
    boarding: 'upcoming',
    departure: departs(false),
    stops_away: null,
    next_stop_id: null,
    stops: null,
  },
});

const frame = (at: string, today: unknown) => ({
  at,
  today,
  departures: { [HOME]: departures },
  alerts,
  vehicles: { [BUS]: liveBus(at) },
});

export function demoRecording(over: Record<string, unknown> = {}): DemoData {
  return DemoData.parse({
    version: 3,
    source: {
      fixture: 'ltc/2026-11-26',
      captured_at: `${DATE}T13:20:00Z`,
      generated_at: '2026-12-01T17:00:00Z',
    },
    anchor: ANCHOR,
    places: { places: [{ stop_id: HOME, walk_minutes: 4, label: null }] },
    schedule: { items: [item] },
    settings: {
      arrive_buffer_min: 10,
      heads_up_min: 10,
      home_gap_min: 180,
      quiet_hours: null,
      show_class_names: false,
      paused_until: null,
    },
    stops: {
      feed_version: '2026-11-29',
      stops: [
        { stop_id: HOME, code: '1234', name: 'Adelaide at Oxford', lat: 43.0, lon: -81.2 },
        { stop_id: CAMPUS, code: '2345', name: 'Natural Science', lat: 43.01, lon: -81.27 },
      ],
    },
    trips: { [BUS]: route(BUS), [BACKUP_BUS]: route(BACKUP_BUS) },
    frames: [
      frame(FRAME_ATS[0], todayResponse([outbound(), returnTrip()])),
      frame(FRAME_ATS[1], todayResponse([outbound({ monitor: monitorOf() }), returnTrip()])),
      frame(
        FRAME_ATS[2],
        todayResponse([outbound({ monitor: monitorOf({ phase: 'LEAVE_SENT' }) }), returnTrip()]),
      ),
    ],
    messages: [HEADS_UP, LEAVE_NOW],
    ...over,
  });
}
