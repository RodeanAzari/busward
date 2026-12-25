import type { PlanVehicleResponse } from '@busward/shared';
import { describe, expect, it } from 'vitest';
import { busGeoJson, busText, busView, MAX_POSITION_AGE_SECS, pathGeoJson } from './bus';

// Shaped like the server's answer for real trip 2314261 (route 02) at ARGYMAL2, from fixture
// ltc/2026-11-30 (stops.txt; bus 347's position from VehiclePositions, 41 s old at 23:47:40Z).
const PATH = [
  { stop_id: 'ARGYMAL2', lat: 43.00292, lon: -81.17351 },
  { stop_id: 'DUNDCLK4', lat: 43.004671, lon: -81.176482 },
  { stop_id: 'DUNDBEA2', lat: 43.003435, lon: -81.180831 },
];
const answer = (over: Partial<PlanVehicleResponse> = {}): PlanVehicleResponse => ({
  plan_id: '0d1f6a6e-8c43-4f43-9b5a-2b6c2a9c3e11',
  as_of: '2026-11-30T23:47:40Z',
  trip: {
    trip_id: '2314261',
    route_id: '02',
    route_short_name: '2',
    service_date: '2026-11-30',
    from_stop_id: 'ARGYMAL2',
    to_stop_id: 'DUNDBEA2',
    path: PATH,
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
  progress: null,
  ...over,
});
const T = Date.parse('2026-11-30T23:47:40Z');

describe('busView', () => {
  it('a fresh position: where, which route, and its age', () => {
    expect(busView(answer(), T, T)).toEqual({
      kind: 'live',
      route: '2',
      at: [-81.17347, 43.002159],
      ageSecs: 41,
      previousTrip: false,
    });
  });

  it('the bus named for our trip, still on its previous trip, is shown and marked so', () => {
    const base = answer();
    if (base.vehicle === null) throw new Error('fixture');
    const prev = answer({ vehicle: { ...base.vehicle, status: 'finishing_previous_trip' } });
    expect(busView(prev, T, T)).toMatchObject({ kind: 'live', previousTrip: true });
  });

  it('the age keeps counting after the answer arrived', () => {
    expect(busView(answer(), T, T + 30_500)).toMatchObject({ kind: 'live', ageSecs: 71 });
  });

  it('a position over 120 s old is not shown, counting the wait since it arrived', () => {
    const at = (ms: number) => busView(answer(), T, T + ms);
    expect(at((MAX_POSITION_AGE_SECS - 41) * 1000)).toMatchObject({ kind: 'live', ageSecs: 120 });
    expect(at((MAX_POSITION_AGE_SECS - 40) * 1000)).toEqual({
      kind: 'none',
      route: '2',
      canceled: false,
    });
  });

  it('no position from the server: none, and says if the bus is cancelled', () => {
    expect(busView(answer({ vehicle: null, reason: 'not_tracked' }), T, T)).toEqual({
      kind: 'none',
      route: '2',
      canceled: false,
    });
    expect(busView(answer({ vehicle: null, reason: 'canceled' }), T, T)).toMatchObject({
      canceled: true,
    });
  });

  it('nothing to show without an answer or without a bus', () => {
    expect(busView(undefined, T, T)).toBeNull();
    expect(busView(answer({ trip: null, vehicle: null, reason: 'no_trip' }), T, T)).toBeNull();
  });

  it('falls back to the route id when the feed has no short name', () => {
    const base = answer();
    if (base.trip === null) throw new Error('fixture');
    const a = answer({ trip: { ...base.trip, route_short_name: null } });
    expect(busView(a, T, T)).toMatchObject({ route: '02' });
  });
});

describe('busText', () => {
  it('says the route and the age in words', () => {
    const live = busView(answer(), T, T);
    if (live === null) throw new Error('no view');
    expect(busText(live)).toEqual({
      title: 'Your bus · Route 2',
      detail: 'Live position, updated 41 s ago',
    });
  });
  it('says when the bus is still finishing its previous trip', () => {
    const base = answer();
    if (base.vehicle === null) throw new Error('fixture');
    const prev = busView(
      answer({ vehicle: { ...base.vehicle, status: 'finishing_previous_trip' } }),
      T,
      T,
    );
    if (prev === null) throw new Error('no view');
    expect(busText(prev).detail).toBe('Finishing its previous trip, position updated 41 s ago');
    expect(busGeoJson(prev).features[0]?.properties?.label).toBe('Your bus, on its previous trip');
    const live = busView(answer(), T, T);
    expect(busGeoJson(live).features[0]?.properties?.label).toBe('Your bus');
  });
  it('says plainly when there is no live position', () => {
    expect(busText({ kind: 'none', route: '2', canceled: false }).detail).toBe('No live position');
    expect(busText({ kind: 'none', route: '2', canceled: true }).detail).toBe(
      'No live position. LTC has cancelled this bus.',
    );
  });
});

describe('GeoJSON', () => {
  it('the route line follows the path in order, as [lon, lat]', () => {
    const line = pathGeoJson(answer()).features[0]?.geometry.coordinates;
    expect(line).toEqual([
      [-81.17351, 43.00292],
      [-81.176482, 43.004671],
      [-81.180831, 43.003435],
    ]);
  });
  it('the route line follows the street path (shape) when the server sends one', () => {
    // The server's cut of shape 78081 (trip 2314261) from ARGYMAL2 to DUNDBEA2, first four
    // and last points, ends rounded to 6 places.
    const SHAPE = [
      { lat: 43.002881, lon: -81.17365 },
      { lat: 43.003109, lon: -81.173769 },
      { lat: 43.00324, lon: -81.17384 },
      { lat: 43.003559, lon: -81.173999 },
      { lat: 43.003378, lon: -81.1808 },
    ];
    const base = answer();
    if (base.trip === null) throw new Error('fixture');
    const withShape = answer({ trip: { ...base.trip, shape: SHAPE } });
    expect(pathGeoJson(withShape).features[0]?.geometry.coordinates).toEqual(
      SHAPE.map((p) => [p.lon, p.lat]),
    );
    // No usable shape (null), or a server older than the field (absent): the stop line.
    const stopLine = PATH.map((p) => [p.lon, p.lat]);
    const noShape = answer({ trip: { ...base.trip, shape: null } });
    expect(pathGeoJson(noShape).features[0]?.geometry.coordinates).toEqual(stopLine);
    expect(base.trip.shape).toBeUndefined();
    expect(pathGeoJson(base).features[0]?.geometry.coordinates).toEqual(stopLine);
  });
  it('no line from fewer than two stops', () => {
    const base = answer();
    if (base.trip === null) throw new Error('fixture');
    const one = answer({ trip: { ...base.trip, path: PATH.slice(0, 1) } });
    expect(pathGeoJson(one).features).toEqual([]);
    expect(pathGeoJson(undefined).features).toEqual([]);
  });
  it('a bus marker only for a live position', () => {
    expect(busGeoJson(busView(answer(), T, T)).features[0]?.geometry.coordinates).toEqual([
      -81.17347, 43.002159,
    ]);
    expect(busGeoJson({ kind: 'none', route: '2', canceled: false }).features).toEqual([]);
    expect(busGeoJson(null).features).toEqual([]);
  });
});
