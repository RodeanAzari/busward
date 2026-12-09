import { describe, expect, it } from 'vitest';
import type { ShownBus } from '../today/live';
import { MAP_BOUNDS, type LngLat } from './area';
import type { BusView } from './bus';
import { busDistanceLine, busTime, fitBounds, formatDistance, mapTrip } from './next-trip';

// Founder decision 2026-12-09: the Map tab shows the one trip taken next, its route all day,
// the live bus from 20 min before leaving until arrival, fitted with the student and their stop.
// Real trip 2314261 (route 02) from ARGYMAL2, fixture ltc/2026-11-30 (as bus.test.ts).

const bus = (trip: string, leave: string, door: string): ShownBus => ({
  option: {
    kind: 'direct',
    leave_at: leave,
    door_arrival_at: door,
    legs: [
      {
        trip_id: trip,
        route_id: '02',
        service_date: '2026-11-30',
        from_stop_id: 'ARGYMAL2',
        to_stop_id: 'NATSCI',
        depart_at: leave,
        arrive_at: door,
      },
    ],
  },
  leaveAt: leave,
  departsAt: leave,
  doorArrivalAt: door,
  live: { kind: 'scheduled' },
});
const toCampus = bus('2314261', '2026-11-30T23:44:00Z', '2026-12-01T00:30:00Z');
const toClass = bus('2314226', '2026-11-30T23:59:00Z', '2026-12-01T00:50:00Z');
const ms = (iso: string) => Date.parse(iso);

describe('mapTrip: one trip, the one taken next', () => {
  const outbound = { id: 'plan-out', kind: 'outbound' as const, bus: toCampus };

  it('shows the next commute’s bus, with its plan for "Where’s my bus" when it goes to campus', () => {
    const t = mapTrip({
      commute: outbound,
      nextClassBus: null,
      away: false,
      now: ms('2026-11-30T20:00:00Z'),
    });
    expect(t?.leg).toEqual({
      trip_id: '2314261',
      service_date: '2026-11-30',
      from_stop_id: 'ARGYMAL2',
      to_stop_id: 'NATSCI',
    });
    expect(t?.planId).toBe('plan-out');
  });

  it('the trip home has no single planned bus: no plan id, still a route', () => {
    const home = { id: 'plan-home', kind: 'return' as const, bus: toCampus };
    const t = mapTrip({
      commute: home,
      nextClassBus: null,
      away: false,
      now: ms('2026-11-30T20:00:00Z'),
    });
    expect(t?.leg.trip_id).toBe('2314261');
    expect(t?.planId).toBeNull();
  });

  it('the next-class bus wins over the commute (it comes first) and has no plan', () => {
    const t = mapTrip({
      commute: outbound,
      nextClassBus: toClass,
      away: false,
      now: ms('2026-11-30T20:00:00Z'),
    });
    expect(t?.leg.trip_id).toBe('2314226');
    expect(t?.planId).toBeNull();
  });

  it('away before a later class with no bus to it: the trip home stays hidden, as on Today', () => {
    const home = { id: 'plan-home', kind: 'return' as const, bus: toCampus };
    const now = ms('2026-11-30T20:00:00Z');
    expect(mapTrip({ commute: home, nextClassBus: null, away: true, now })).toBeNull();
    expect(mapTrip({ commute: outbound, nextClassBus: null, away: true, now })).not.toBeNull();
  });

  it('nothing to show: no trip, a commute with no bus, or the trip is over', () => {
    const now = ms('2026-11-30T20:00:00Z');
    expect(mapTrip({ commute: null, nextClassBus: null, away: false, now })).toBeNull();
    expect(
      mapTrip({ commute: { ...outbound, bus: null }, nextClassBus: null, away: false, now }),
    ).toBeNull();
    const arrived = ms(toCampus.doorArrivalAt);
    expect(
      mapTrip({ commute: outbound, nextClassBus: null, away: false, now: arrived - 1 }),
    ).not.toBeNull();
    expect(
      mapTrip({ commute: outbound, nextClassBus: null, away: false, now: arrived }),
    ).toBeNull();
  });

  it('the live bus is shown from 20 min before leaving until arrival; the route all day', () => {
    const t = mapTrip({
      commute: outbound,
      nextClassBus: null,
      away: false,
      now: ms('2026-11-30T12:00:00Z'),
    });
    if (t === null) throw new Error('expected a trip');
    const leave = ms(toCampus.leaveAt);
    expect(busTime(t, leave - 20 * 60_000 - 1)).toBe(false);
    expect(busTime(t, leave - 20 * 60_000)).toBe(true);
    expect(busTime(t, ms(toCampus.doorArrivalAt) - 1)).toBe(true);
    expect(busTime(t, ms(toCampus.doorArrivalAt))).toBe(false);
  });
});

describe('fitBounds: what the map zooms to', () => {
  const me: LngLat = [-81.2, 42.99];
  const busAt: LngLat = [-81.17347, 43.002159];
  const stop: LngLat = [-81.17351, 43.00292];
  const route: LngLat[] = [stop, [-81.180831, 43.003435], [-81.273174, 43.010172]];

  it('with a live bus: the student, the bus and the boarding stop, not the whole route', () => {
    expect(fitBounds({ me, bus: busAt, boarding: stop, route })).toEqual([
      -81.2, 42.99, -81.17347, 43.00292,
    ]);
  });

  it('without a live bus: the route and the student', () => {
    expect(fitBounds({ me, bus: null, boarding: stop, route })).toEqual([
      -81.273174, 42.99, -81.17351, 43.010172,
    ]);
  });

  it('leaves out points outside the tiles (a bad fix must not send the map away)', () => {
    const away: LngLat = [-79.38, 43.65]; // Toronto
    expect(fitBounds({ me: away, bus: busAt, boarding: stop, route })).toEqual(
      fitBounds({ me: null, bus: busAt, boarding: stop, route }),
    );
  });

  it('opens a small box around one point instead of zooming into it; null with nothing', () => {
    const box = fitBounds({ me: null, bus: null, boarding: null, route: [stop] });
    if (box === null) throw new Error('expected a box');
    expect(box[2] - box[0]).toBeCloseTo(0.004);
    expect(box[3] - box[1]).toBeCloseTo(0.004);
    expect(fitBounds({ me: null, bus: null, boarding: null, route: [] })).toBeNull();
    expect(MAP_BOUNDS).toBeDefined();
  });
});

describe('busDistanceLine: how far the bus is', () => {
  const live = (previousTrip = false): BusView => ({
    kind: 'live',
    route: '2',
    at: [-81.17347, 43.002159],
    ageSecs: 10,
    previousTrip,
  });
  // 0.01° of latitude is 1112 m.
  const me: LngLat = [-81.17347, 43.012159];

  it('says the distance from the student and the stops before their stop', () => {
    expect(busDistanceLine({ bus: live(), me, stopsAway: 3 })).toBe(
      'Bus is 1.1 km from you · 3 stops from your stop',
    );
    expect(busDistanceLine({ bus: live(), me, stopsAway: 1 })).toBe(
      'Bus is 1.1 km from you · your stop is next',
    );
  });

  it('without a position, only the stops; on its previous trip, never stops away', () => {
    expect(busDistanceLine({ bus: live(), me: null, stopsAway: 3 })).toBe('3 stops from your stop');
    expect(busDistanceLine({ bus: live(true), me, stopsAway: 3 })).toBe('Bus is 1.1 km from you');
    expect(busDistanceLine({ bus: live(true), me: null, stopsAway: 3 })).toBeNull();
  });

  it('says nothing without a live bus (never a guess, §5.5)', () => {
    const none: BusView = { kind: 'none', route: '2', canceled: false };
    expect(busDistanceLine({ bus: none, me, stopsAway: 3 })).toBeNull();
    expect(busDistanceLine({ bus: null, me, stopsAway: 3 })).toBeNull();
  });

  it('rounds to 50 m under a kilometre and to 0.1 km above', () => {
    expect(formatDistance(0)).toBe('50 m');
    expect(formatDistance(349)).toBe('350 m');
    expect(formatDistance(949)).toBe('950 m');
    expect(formatDistance(950)).toBe('1.0 km');
    expect(formatDistance(1449)).toBe('1.4 km');
  });
});
