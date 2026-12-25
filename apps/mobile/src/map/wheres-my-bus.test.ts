import type { PlanVehicleResponse } from '@busward/shared';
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

// Shaped like the server's answer for real trip 2314261 (route 02) boarding at FLORKEL2 and
// getting off at NATSCI, from fixture ltc/2026-11-30 at 23:47:40Z (packages/gtfs
// progress.test.ts): bus 3347 waiting at ARGYMAL2, 13 stops away, leaving FLORKEL2 at 23:58:15Z
// (18:58 Toronto; timetable 18:58:18). The stop list is the Trip Updates' times for seqs 17–29
// (decoded from the snapshot), 16 CLARWHI2 passed, and NATSCI's predicted arrival 00:25:21Z.
const NAMES: Record<string, string> = {
  ARGYMAL2: 'Argyle Mall',
  CLARWHI2: 'Clarke at Whitney',
  DUNDCLK4: 'Dundas at Clarke',
  FLORKEL2: 'Florence at Kellogg',
  NATSCI: 'Natural Sciences',
};
const name = (id: string) => NAMES[id];
type Progress = NonNullable<PlanVehicleResponse['progress']>;
type Stop = NonNullable<Progress['stops']>[number];
const stop = (
  stop_sequence: number,
  stop_id: string,
  state: Stop['state'],
  at: string | null,
  role: Stop['role'] = null,
  live = at !== null,
): Stop => ({ stop_id, stop_sequence, state, at: at && `2026-${at}Z`, live, role });
const STOPS: Stop[] = [
  stop(16, 'CLARWHI2', 'passed', null),
  stop(17, 'ARGYMAL2', 'next', '11-30T23:49:59'),
  ...(
    [
      [18, 'DUNDCLK4', '23:51:48'],
      [19, 'DUNDBEA2', '23:52:29'],
      [20, 'DUNDTHR', '23:53:14'],
      [21, 'DUNDBUR2', '23:54:09'],
      [22, 'DUNDFIR2', '23:54:45'],
      [23, 'DUNDHAL2', '23:55:29'],
      [24, 'DUNDHAL4', '23:56:00'],
      [25, 'HIGBDUN2', '23:56:17'],
      [26, 'FLORHIG2', '23:56:55'],
      [27, 'FLORASH2', '23:57:30'],
      [28, 'FLORELE2', '23:57:51'],
    ] as const
  ).map(([seq, id, t]) => stop(seq, id, 'upcoming', `11-30T${t}`)),
  stop(29, 'FLORKEL2', 'upcoming', '11-30T23:58:15', 'boarding'),
  stop(59, 'NATSCI', 'upcoming', '12-01T00:25:21', 'alighting'),
];
const progress = (over: Partial<Progress> = {}): Progress => ({
  boarding: 'upcoming',
  departure: { at: '2026-11-30T23:58:15Z', scheduled_at: '2026-11-30T23:58:18Z', live: true },
  stops_away: 13,
  next_stop_id: 'ARGYMAL2',
  stops: STOPS,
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
  it('a live bus on the trip: minutes, stops away, the live time and every stop in words', () => {
    const v = view(answer());
    expect(v).toMatchObject({
      title: 'Route 2',
      minutes: 10,
      tag: 'Live position',
      headline: '13 stops away',
      detail: 'Live: leaves your stop at 6:58.',
    });
    expect(v?.rows).toHaveLength(15);
    expect(v?.rows.slice(0, 3)).toEqual([
      { key: '16', title: 'Clarke at Whitney', detail: 'Passed', mark: 'passed' },
      { key: '17', title: 'Argyle Mall', detail: 'Bus is heading here · 6:49', mark: 'bus' },
      { key: '18', title: 'Dundas at Clarke', detail: '6:51', mark: 'between' },
    ]);
    expect(v?.rows.slice(-2)).toEqual([
      { key: '29', title: 'Florence at Kellogg', detail: 'Your stop · 6:58', mark: 'mine' },
      { key: '59', title: 'Natural Sciences', detail: 'You get off here · 7:25', mark: 'off' },
    ]);
    // Exactly one stop is marked as where the bus is heading.
    expect(v?.rows.filter((r) => r.mark === 'bus')).toHaveLength(1);
  });

  it('the bus heading to your stop: said on your stop, no separate bus row', () => {
    const one = view(
      answer({
        progress: progress({
          stops_away: 1,
          next_stop_id: 'FLORKEL2',
          stops: [
            stop(28, 'FLORELE2', 'passed', null),
            stop(29, 'FLORKEL2', 'next', '11-30T23:58:15', 'boarding'),
            stop(59, 'NATSCI', 'upcoming', '12-01T00:25:21', 'alighting'),
          ],
        }),
      }),
    );
    expect(one?.headline).toBe('Your stop is next');
    expect(one?.rows.map((r) => [r.mark, r.detail])).toEqual([
      ['passed', 'Passed'],
      ['mine', 'Your stop, bus is heading here · 6:58'],
      ['off', 'You get off here · 7:25'],
    ]);
  });

  it('skipped stops say so in words; a skipped get-off stop too', () => {
    // 2314261 seq 30 FLOREGE2 is SKIPPED in the same snapshot.
    const v = view(
      answer({
        progress: progress({
          stops: [
            stop(17, 'ARGYMAL2', 'next', '11-30T23:49:59'),
            stop(30, 'FLOREGE2', 'skipped', null),
            stop(31, 'TEGEDUN1', 'upcoming', '11-30T23:59:21', 'boarding'),
            stop(59, 'NATSCI', 'skipped', null, 'alighting'),
          ],
        }),
      }),
    );
    expect(v?.rows.map((r) => [r.key, r.mark, r.detail])).toEqual([
      ['17', 'bus', 'Bus is heading here · 6:49'],
      ['30', 'skipped', 'LTC says the bus will not stop here'],
      ['31', 'mine', 'Your stop · 6:59'],
      ['59', 'skipped', 'You get off here, but LTC says the bus will not stop here'],
    ]);
  });

  it('a scheduled time in the list is labelled scheduled, never shown as live', () => {
    const v = view(
      answer({
        progress: progress({
          stops: [
            stop(17, 'ARGYMAL2', 'next', '11-30T23:48:00', null, false),
            stop(18, 'DUNDCLK4', 'upcoming', '11-30T23:49:01', null, false),
            stop(29, 'FLORKEL2', 'upcoming', '11-30T23:58:18', 'boarding', false),
            stop(59, 'NATSCI', 'upcoming', '12-01T00:27:00', 'alighting', false),
          ],
        }),
      }),
    );
    expect(v?.rows.map((r) => r.detail)).toEqual([
      'Bus is heading here · scheduled 6:48',
      'scheduled 6:49',
      'Your stop · scheduled 6:58',
      'You get off here · scheduled 7:27',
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
    // Not on this trip yet: none of the trip's stops is marked as where the bus is.
    expect(v?.rows.slice(1).map((r) => r.mark)).toEqual(['mine', 'off']);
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
          stops: [
            stop(29, 'FLORKEL2', 'upcoming', '11-30T23:58:18', 'boarding', false),
            stop(59, 'NATSCI', 'upcoming', '12-01T00:27:00', 'alighting', false),
          ],
        }),
      }),
    );
    expect(v).toMatchObject({
      tag: 'No live position',
      headline: 'Leaves your stop at 6:58',
      detail: 'Scheduled · no live data: 6:58 at your stop.',
    });
    expect(v?.rows.map((r) => r.detail)).toEqual([
      'Your stop · scheduled 6:58',
      'You get off here · scheduled 7:27',
    ]);
  });

  it('a position gone stale on the phone drops the live tag and the stop count', () => {
    // 41 s old when it arrived; 80 s later it is 121 s old.
    const v = view(answer(), T + 80_000);
    expect(v).toMatchObject({ tag: 'No live position', headline: 'Leaves your stop at 6:58' });
    // The bus's place in the list is no longer known: only the student's two stops.
    expect(v?.rows.map((r) => [r.key, r.mark])).toEqual([
      ['29', 'mine'],
      ['59', 'off'],
    ]);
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
          progress: progress({
            boarding,
            departure: null,
            stops_away: null,
            next_stop_id: null,
            stops: null,
          }),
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

  it('a server from before the stop list: your stop with its labelled time, and getting off', () => {
    expect(view(answer({ progress: progress({ stops: null }) }))?.rows).toEqual([
      { key: 'mine', title: 'Florence at Kellogg', detail: 'Your stop · 6:58', mark: 'mine' },
      { key: 'off', title: 'Natural Sciences', detail: 'You get off here', mark: 'off' },
    ]);
  });

  it('no progress from the server, unknown stop names, no answer, no trip', () => {
    expect(view(answer({ progress: null }))?.headline).toBe('No stop times for this bus right now');
    const base = answer();
    if (base.trip === null) throw new Error('fixture');
    const odd = view(answer({ trip: { ...base.trip, to_stop_id: 'XYZ1' }, progress: null }));
    expect(odd?.rows.at(-1)?.title).toBe('Stop XYZ1');
    const list = view(answer({ progress: progress({ stops: [stop(5, 'XYZ2', 'passed', null)] }) }));
    expect(list?.rows[0]?.title).toBe('Stop XYZ2');
    expect(view(undefined)).toBeNull();
    expect(
      view(answer({ trip: null, vehicle: null, reason: 'no_trip', progress: null })),
    ).toBeNull();
  });
});
