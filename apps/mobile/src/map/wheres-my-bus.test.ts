import type { PlanVehicleResponse } from '@bustle/shared';
import { describe, expect, it } from 'vitest';
import { wheresMyBusRoute, wheresMyBusView } from './wheres-my-bus';

describe('wheresMyBusRoute', () => {
  it('puts the plan id in the path, escaped', () => {
    expect(wheresMyBusRoute('0d1f6a6e-8c43-4f43-9b5a-2b6c2a9c3e11')).toBe(
      '/bus/0d1f6a6e-8c43-4f43-9b5a-2b6c2a9c3e11',
    );
    expect(wheresMyBusRoute('a/b')).toBe('/bus/a%2Fb');
  });
});

// Shaped like the server's answer for real trip 2314261 (route 02) boarding at FLORKEL2, from
// fixture ltc/2026-11-30 at 23:47:40Z (packages/gtfs progress.test.ts): bus 347 waiting at
// ARGYMAL2, 13 stops away, leaving FLORKEL2 at 23:58:15Z (18:58 Toronto; timetable 18:58:18).
const NAMES: Record<string, string> = {
  ARGYMAL2: 'Argyle Mall',
  FLORKEL2: 'Florence at Kellogg',
  NATSCI: 'Natural Sciences',
};
const name = (id: string) => NAMES[id];
type Progress = NonNullable<PlanVehicleResponse['progress']>;
const progress = (over: Partial<Progress> = {}): Progress => ({
  boarding: 'upcoming',
  departure: { at: '2026-11-30T23:58:15Z', scheduled_at: '2026-11-30T23:58:18Z', live: true },
  stops_away: 13,
  next_stop_id: 'ARGYMAL2',
  ...over,
});
const answer = (over: Partial<PlanVehicleResponse> = {}): PlanVehicleResponse => ({
  plan_id: '0d1f6a6e-8c43-4f43-9b5a-2b6c2a9c3e11',
  as_of: '2026-11-30T23:47:40Z',
  trip: {
    trip_id: '2314261',
    route_id: '02',
    route_short_name: '2',
    service_date: '2026-11-30',
    from_stop_id: 'FLORKEL2',
    to_stop_id: 'NATSCI',
    path: [],
  },
  vehicle: {
    lat: 43.002159,
    lon: -81.17347,
    bearing: 344,
    recorded_at: '2026-11-30T23:46:59Z',
    age_seconds: 41,
    status: 'on_this_trip',
  },
  reason: null,
  progress: progress(),
  ...over,
});
const T = Date.parse('2026-11-30T23:47:40Z');
const view = (a: PlanVehicleResponse | undefined, now = T) => wheresMyBusView(a, T, now, name);

describe('wheresMyBusView', () => {
  it('a live bus on the trip: minutes, stops away, the live time and the stops in words', () => {
    expect(view(answer())).toEqual({
      title: 'Route 2',
      minutes: 10,
      tag: 'Live position',
      headline: '13 stops away',
      detail: 'Live: leaves your stop at 6:58.',
      rows: [
        { key: 'bus', title: 'Argyle Mall', detail: 'Bus is heading here', mark: 'bus' },
        { key: 'between', title: '11 more stops', detail: null, mark: 'between' },
        { key: 'mine', title: 'Florence at Kellogg', detail: 'Your stop · 6:58', mark: 'mine' },
        { key: 'off', title: 'Natural Sciences', detail: 'You get off here', mark: 'off' },
      ],
    });
  });

  it('two stops away: no "more stops" row; one: your stop is next', () => {
    const two = view(answer({ progress: progress({ stops_away: 2 }) }));
    expect(two?.rows.map((r) => r.key)).toEqual(['bus', 'mine', 'off']);
    const three = view(answer({ progress: progress({ stops_away: 3 }) }));
    expect(three?.rows[1]?.title).toBe('1 more stop');
    const one = view(answer({ progress: progress({ stops_away: 1, next_stop_id: 'FLORKEL2' }) }));
    expect(one?.headline).toBe('Your stop is next');
    expect(one?.rows.map((r) => r.detail)).toEqual([
      'Your stop, bus is heading here · 6:58',
      'You get off here',
    ]);
  });

  it('the bus finishing its previous trip: said in words, no stop count', () => {
    const base = answer();
    if (base.vehicle === null) throw new Error('fixture');
    const v = view(
      answer({
        vehicle: { ...base.vehicle, status: 'finishing_previous_trip' },
        // Even if a count came, it is not this trip's.
        progress: progress({ stops_away: 13 }),
      }),
    );
    expect(v).toMatchObject({
      tag: 'On its previous trip',
      headline: 'Finishing its previous trip',
      detail: 'Live: leaves your stop at 6:58.',
    });
    expect(v?.rows[0]).toEqual({
      key: 'bus',
      title: 'Your bus',
      detail: 'Finishing its previous trip',
      mark: 'bus',
    });
  });

  it('a scheduled departure is labelled as scheduled, never as live', () => {
    const v = view(
      answer({
        vehicle: null,
        reason: 'not_tracked',
        progress: progress({
          departure: {
            at: '2026-11-30T23:58:18Z',
            scheduled_at: '2026-11-30T23:58:18Z',
            live: false,
          },
          stops_away: null,
          next_stop_id: null,
        }),
      }),
    );
    expect(v).toMatchObject({
      tag: 'No live position',
      headline: 'Leaves your stop at 6:58',
      detail: 'Scheduled · no live data: 6:58 at your stop.',
    });
    expect(v?.rows.map((r) => r.key)).toEqual(['mine', 'off']);
  });

  it('a position gone stale on the phone drops the live tag and the stop count', () => {
    // 41 s old when it arrived; 80 s later it is 121 s old.
    const v = view(answer(), T + 80_000);
    expect(v).toMatchObject({ tag: 'No live position', headline: 'Leaves your stop at 6:58' });
    expect(v?.rows.map((r) => r.key)).toEqual(['mine', 'off']);
  });

  it('the bus past the stop, cancelled or skipping it: says so, no minutes', () => {
    const cases = [
      ['passed', 'Your bus has left your stop'],
      ['canceled', 'LTC has cancelled this bus'],
      ['skipped', 'This bus will not stop at your stop'],
    ] as const;
    for (const [boarding, headline] of cases) {
      const v = view(
        answer({
          progress: progress({ boarding, departure: null, stops_away: null, next_stop_id: null }),
        }),
      );
      expect(v).toMatchObject({ minutes: null, headline, detail: null });
      expect(v?.rows.map((r) => r.detail)).toEqual(['Your stop', 'You get off here']);
    }
  });

  it('minutes count down and never go below zero', () => {
    expect(view(answer(), Date.parse('2026-11-30T23:57:00Z'))?.minutes).toBe(1);
    expect(view(answer(), Date.parse('2026-11-30T23:59:00Z'))?.minutes).toBe(0);
  });

  it('no progress from the server, unknown stop names, no answer, no trip', () => {
    expect(view(answer({ progress: null }))?.headline).toBe('No stop times for this bus right now');
    const base = answer();
    if (base.trip === null) throw new Error('fixture');
    const odd = view(answer({ trip: { ...base.trip, to_stop_id: 'XYZ1' } }));
    expect(odd?.rows.at(-1)?.title).toBe('Stop XYZ1');
    expect(view(undefined)).toBeNull();
    expect(
      view(answer({ trip: null, vehicle: null, reason: 'no_trip', progress: null })),
    ).toBeNull();
  });
});
