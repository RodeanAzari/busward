import type { StopsResponse, TodayOption, TodayResponse } from '@busward/shared';
import { describe, expect, it } from 'vitest';
import { mapStops, stopsGeoJson } from './markers';

// Real LTC stops (data/fixtures/ltc/2026-11-30 stops.txt). Today commutes are cut to the fields mapStops reads.
const stops: StopsResponse['stops'] = [
  {
    stop_id: 'RICHCHE1',
    code: '1464',
    name: 'Richmond at Cheapside NB - #1464',
    lat: 43.001527,
    lon: -81.256205,
  },
  {
    stop_id: 'NATSCI',
    code: '1222',
    name: 'Natural Science - #1222',
    lat: 43.010172,
    lon: -81.273174,
  },
  {
    stop_id: 'ALUMHAL1',
    code: '141',
    name: 'Alumni Hall EB - #141',
    lat: 43.006041,
    lon: -81.274944,
  },
];

const leg = (from: string, to: string): TodayOption['legs'][number] => ({
  trip_id: 't1',
  route_id: '02',
  service_date: '2026-12-08',
  from_stop_id: from,
  to_stop_id: to,
  depart_at: '2026-12-08T13:35:00Z',
  arrive_at: '2026-12-08T13:50:00Z',
});
const option = (to: string, from = 'RICHCHE1'): TodayOption => ({
  kind: 'direct',
  leave_at: '2026-12-08T13:30:00Z',
  door_arrival_at: '2026-12-08T13:55:00Z',
  legs: [leg(from, to)],
});

function today(
  commutes: { kind: 'outbound' | 'return'; primary: TodayOption | null }[],
): TodayResponse {
  return {
    date: '2026-12-08',
    times: 'scheduled',
    campus_data: 'stand_in',
    commutes: commutes.map((c, i) => ({
      id: `00000000-0000-4000-8000-00000000000${String(i)}`,
      item_id: `00000000-0000-4000-8000-10000000000${String(i)}`,
      kind: c.kind,
      state: 'PLANNED',
      target_at: '2026-12-08T14:00:00Z',
      leave_at: null,
      primary: c.primary,
      backup: null,
      safe: null,
      walk_instead_minutes: null,
      next: [],
      last_bus: null,
    })),
  };
}

const home = (stop_id: string) => ({ stop_id, walk_minutes: 4, label: null });

describe('mapStops', () => {
  it('marks home stops, then the campus stop where each outbound bus ends', () => {
    const t = today([{ kind: 'outbound', primary: option('NATSCI') }]);
    expect(mapStops([home('RICHCHE1')], t, stops)).toEqual([
      {
        stopId: 'RICHCHE1',
        name: 'Richmond at Cheapside NB - #1464',
        kind: 'home',
        at: [-81.256205, 43.001527],
      },
      {
        stopId: 'NATSCI',
        name: 'Natural Science - #1222',
        kind: 'campus',
        at: [-81.273174, 43.010172],
      },
    ]);
  });

  it('uses the last leg of a transfer trip, not the transfer stop', () => {
    const transfer: TodayOption = {
      ...option('ALUMHAL1'),
      kind: 'transfer',
      legs: [leg('RICHCHE1', 'NATSCI'), leg('NATSCI', 'ALUMHAL1')],
    };
    const marked = mapStops(
      [home('RICHCHE1')],
      today([{ kind: 'outbound', primary: transfer }]),
      stops,
    );
    expect(marked.map((m) => [m.stopId, m.kind])).toEqual([
      ['RICHCHE1', 'home'],
      ['ALUMHAL1', 'campus'],
    ]);
  });

  it('skips returns, commutes with no route, and repeats', () => {
    const t = today([
      { kind: 'outbound', primary: option('NATSCI') },
      { kind: 'outbound', primary: option('NATSCI') },
      { kind: 'outbound', primary: null },
      { kind: 'return', primary: option('RICHCHE1', 'ALUMHAL1') },
    ]);
    expect(mapStops([home('RICHCHE1')], t, stops).map((m) => m.stopId)).toEqual([
      'RICHCHE1',
      'NATSCI',
    ]);
  });

  it('marks a stop that is both home and campus once, as home', () => {
    const t = today([{ kind: 'outbound', primary: option('NATSCI') }]);
    expect(mapStops([home('NATSCI')], t, stops)).toMatchObject([
      { stopId: 'NATSCI', kind: 'home' },
    ]);
  });

  it('leaves out stops not in the stop list, and works before /today loads', () => {
    expect(
      mapStops([home('GONE'), home('RICHCHE1')], undefined, stops).map((m) => m.stopId),
    ).toEqual(['RICHCHE1']);
    expect(mapStops([home('RICHCHE1')], undefined, [])).toEqual([]);
  });
});

describe('stopsGeoJson', () => {
  it('makes one point per stop, longitude first', () => {
    const geo = stopsGeoJson(mapStops([home('RICHCHE1')], undefined, stops));
    expect(geo).toEqual({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 'RICHCHE1',
          properties: { kind: 'home', name: 'Richmond at Cheapside NB - #1464' },
          geometry: { type: 'Point', coordinates: [-81.256205, 43.001527] },
        },
      ],
    });
  });
});
