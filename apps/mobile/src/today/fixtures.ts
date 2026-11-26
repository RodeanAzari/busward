import { DeparturesResponse, ScheduleItem, TodayResponse, type TodayOption } from '@bustle/shared';

// Test data for src/today, in the API's own shapes (parsed with its zod schemas, so a fixture
// the server could never send fails here). IDs are in LTC's real formats (stop "ADELOSG1",
// route "02", numeric trip ids). Thursday 2026-11-26 is EST (UTC−5): 9:30 in Toronto is 14:30Z.

export const DATE = '2026-11-26';
export const ITEM_ID = '7f3c1a52-1b7e-4d0e-9a51-0c8a7a3c9d01';
export const PLAN_ID = '0d1f6a6e-8c43-4f43-9b5a-2b6c2a9c3e11';
export const RETURN_ID = '5a0b7d3e-6c2f-4a8e-8d1b-3e4f5a6b7c22';

export const HOME = 'ADELOSG1';
export const CAMPUS = 'WESTCAM1';
export const TRANSFER = 'RICHDUN1';

export const item: ScheduleItem = ScheduleItem.parse({
  id: ITEM_ID,
  label: 'CALC 1000',
  building_code: 'NS',
  room: '145',
  weekdays: [4],
  start_secs: 9.5 * 3600,
  end_secs: 10.5 * 3600,
  first_date: '2026-09-08',
  last_date: '2026-12-08',
});

const leg = (
  trip: string,
  route: string,
  from: string,
  to: string,
  depart: string,
  arrive: string,
) => ({
  trip_id: trip,
  route_id: route,
  service_date: DATE,
  from_stop_id: from,
  to_stop_id: to,
  depart_at: `${DATE}T${depart}:00Z`,
  arrive_at: `${DATE}T${arrive}:00Z`,
});

/** Leave 8:32, Route 2 at 8:40 from home, off 9:01, at the building 9:05 (class 9:30). */
export const primary: TodayOption = {
  kind: 'direct',
  leave_at: `${DATE}T13:32:00Z`,
  door_arrival_at: `${DATE}T14:05:00Z`,
  legs: [leg('2314125', '02', HOME, CAMPUS, '13:40', '14:01')],
};

/** Route 2 at 8:55, at the building 9:20: still on time. */
export const backup: TodayOption = {
  kind: 'direct',
  leave_at: `${DATE}T13:47:00Z`,
  door_arrival_at: `${DATE}T14:20:00Z`,
  legs: [leg('2314126', '02', HOME, CAMPUS, '13:55', '14:16')],
};

/** Route 13 then Route 6 via a transfer: at the building 9:24. */
export const transfer: TodayOption = {
  kind: 'transfer',
  leave_at: `${DATE}T13:40:00Z`,
  door_arrival_at: `${DATE}T14:24:00Z`,
  legs: [
    leg('2399001', '13', HOME, TRANSFER, '13:48', '14:02'),
    leg('2399002', '06', TRANSFER, CAMPUS, '14:08', '14:20'),
  ],
};

type Commute = TodayResponse['commutes'][number];

export function outbound(over: Partial<Commute> = {}): Commute {
  return {
    id: PLAN_ID,
    item_id: ITEM_ID,
    kind: 'outbound',
    state: 'PLANNED',
    target_at: `${DATE}T14:20:00Z`, // 9:30 class − 10 min buffer
    leave_at: primary.leave_at,
    primary,
    backup: { option: backup, minutes_late: 0 },
    safe: null,
    walk_instead_minutes: null,
    next: [],
    last_bus: null,
    ...over,
  };
}

const home = (trip: string, depart: string, arrive: string, leave: string): TodayOption => ({
  kind: 'direct',
  leave_at: `${DATE}T${leave}:00Z`,
  door_arrival_at: `${DATE}T${arrive}:00Z`,
  legs: [leg(trip, '02', CAMPUS, HOME, depart, arrive)],
});

/** Class ends 10:30 (15:30Z); buses home 10:42 and 10:57; last bus 23:52 (04:52Z next day). */
export const returnNext = [
  home('2314200', '15:42', '16:05', '15:35'),
  home('2314201', '15:57', '16:20', '15:50'),
];
export const lastBus: TodayOption = {
  kind: 'direct',
  leave_at: '2026-11-27T04:45:00Z',
  door_arrival_at: '2026-11-27T05:10:00Z',
  legs: [
    {
      ...leg('2314299', '02', CAMPUS, HOME, '00:00', '00:00'),
      depart_at: '2026-11-27T04:52:00Z',
      arrive_at: '2026-11-27T05:06:00Z',
    },
  ],
};

export function returnTrip(over: Partial<Commute> = {}): Commute {
  return {
    id: RETURN_ID,
    item_id: ITEM_ID,
    kind: 'return',
    state: 'PLANNED',
    target_at: `${DATE}T15:30:00Z`,
    leave_at: null,
    primary: null,
    backup: null,
    safe: null,
    walk_instead_minutes: null,
    next: returnNext,
    last_bus: lastBus,
    ...over,
  };
}

export function todayResponse(commutes: Commute[]): TodayResponse {
  return TodayResponse.parse({
    date: DATE,
    times: 'scheduled',
    campus_data: 'stand_in',
    commutes,
  });
}

export const at = (hhmm: string) => Date.parse(`${DATE}T${hhmm}:00Z`);

type Departure = DeparturesResponse['departures'][number];

export function departuresAt(
  stopId: string,
  departures: Partial<Departure>[],
  realtime: DeparturesResponse['realtime'] = 'live',
): DeparturesResponse {
  return DeparturesResponse.parse({
    stop_id: stopId,
    as_of: `${DATE}T13:30:00Z`,
    realtime,
    realtime_as_of: realtime === 'live' ? `${DATE}T13:29:45Z` : null,
    departures: departures.map((d) => ({
      trip_id: '2314125',
      route_id: '02',
      route_short_name: '02',
      headsign: '2B Bonaventure via Dundas',
      service_date: DATE,
      scheduled_at: `${DATE}T13:40:00Z`,
      expected_at: `${DATE}T13:40:00Z`,
      time_source: 'live',
      status: 'on_time',
      delay_minutes: 0,
      ...d,
    })),
  });
}
