import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeTripUpdates, type TripUpdatesFeed } from './rt.ts';
import { decodeVehiclePositions, type VehiclePositionsFeed } from './rt-vehicles.ts';
import { parseStaticZip } from './static.ts';
import { indexFeed, timetableOn } from './timetable.ts';
import { legPath, vehicleForLeg, type LegRef, type LegVehicle } from './vehicle.ts';

// Real snapshots. Expected values were read from the decoded feeds and the zip's stops.txt /
// stop_times.txt with a throwaway script and unzip, not from this code. Times UTC.
//
// ltc/2026-11-30, 23:47:38Z snapshot (VP header 23:47:14Z, Monday service day 2026-11-30):
//   2314261 (02): vehicle at 43.002159, -81.173470, bearing 344, timestamp 23:46:59Z,
//     stopped at ARGYMAL2 (seq 17). Stops 17–20: ARGYMAL2 43.00292,-81.17351;
//     DUNDCLK4 43.004671,-81.176482; DUNDBEA2 43.003435,-81.180831; DUNDTHR 43.001981,-81.186037.
//   2314157 (02): in Trip Updates with no bus named; in no Vehicle Positions entity.
// ltc/2026-12-01-late, 05:06:20Z snapshot (VP header 05:06:17Z, after midnight): 2314235 (02)
//   in Trip Updates as 20261201, in Vehicle Positions as 20261202, at 42.99617, -81.15705,
//   timestamp 05:06:13Z.
// ltc/2026-12-02-cancel, 21:09:09Z snapshot: 2317824 (13) CANCELED on 20261202; no vehicle.

const read = (path: string) =>
  new Uint8Array(readFileSync(new URL(`../../../data/fixtures/ltc/${path}`, import.meta.url)));
const snap = (dir: string) => ({
  tripUpdates: decodeTripUpdates(read(`${dir}/tripUpdates.pb`)),
  vehicles: decodeVehiclePositions(read(`${dir}/vehiclePositions.pb`)),
});
const at = (iso: string) => Temporal.Instant.from(iso);
const date = (d: string) => Temporal.PlainDate.from(d);

const MON = snap('2026-11-30/rt/2026-11-30T23-47-38Z');
const LATE = snap('2026-12-01-late/rt/2026-12-02T05-06-20Z');
const CANCEL = snap('2026-12-02-cancel/rt/2026-12-02T21-09-09Z');

const leg = (tripId: string, serviceDate: string, from = 'ARGYMAL2', fromSeq = 17, toSeq = 20) =>
  ({ tripId, serviceDate: date(serviceDate), fromStopId: from, fromSeq, toSeq }) satisfies LegRef;

describe('decodeVehiclePositions on a real snapshot', () => {
  it('reads every vehicle with its trip, place and time, rejecting none', () => {
    expect(MON.vehicles.timestamp.toString()).toBe('2026-11-30T23:47:14Z');
    expect(MON.vehicles.vehicles).toHaveLength(14);
    expect(MON.vehicles.rejected).toBe(0);
    const v = MON.vehicles.vehicles.find((x) => x.tripId === '2314261');
    expect(v?.startDate.toString()).toBe('2026-11-30');
    expect(v?.lat).toBeCloseTo(43.002159, 5);
    expect(v?.lon).toBeCloseTo(-81.17347, 5);
    expect(v?.bearing).toBe(344);
    expect(v?.timestamp?.toString()).toBe('2026-11-30T23:46:59Z');
    expect(v?.vehicleId).toBe('3347');
  });
});

describe('vehicleForLeg', () => {
  const now = at('2026-11-30T23:47:40Z');

  it('a tracked bus: its live position and how old it is', () => {
    const v = vehicleForLeg(leg('2314261', '2026-11-30'), MON, now, null);
    expect(v).toMatchObject({ kind: 'live', onTrip: 'this_trip', bearing: 344, ageSecs: 41 });
    if (v.kind !== 'live') throw new Error('not live');
    expect(v.lat).toBeCloseTo(43.002159, 5);
    expect(v.lon).toBeCloseTo(-81.17347, 5);
    expect(v.recordedAt.toString()).toBe('2026-11-30T23:46:59Z');
  });

  it('a trip no bus is running yet: none, never a position from the timetable', () => {
    expect(vehicleForLeg(leg('2314157', '2026-11-30', 'NATSCI', 1, 5), MON, now, null)).toEqual({
      kind: 'none',
      reason: 'not_tracked',
    });
  });

  it('the same trip on another service date is not this bus', () => {
    for (const d of ['2026-11-29', '2026-12-01']) {
      expect(vehicleForLeg(leg('2314261', d), MON, now, null)).toEqual({
        kind: 'none',
        reason: 'not_tracked',
      });
    }
  });

  it('a feed or a position older than 120 s is stale', () => {
    // Bus measured 23:46:59Z, feed header 23:47:14Z.
    const l = leg('2314261', '2026-11-30');
    expect(vehicleForLeg(l, MON, at('2026-11-30T23:48:59Z'), null)).toMatchObject({ ageSecs: 120 });
    expect(vehicleForLeg(l, MON, at('2026-11-30T23:49:00Z'), null)).toEqual({
      kind: 'none',
      reason: 'position_stale',
    });
    expect(vehicleForLeg(l, MON, at('2026-11-30T23:49:15Z'), null)).toEqual({
      kind: 'none',
      reason: 'feed_stale',
    });
  });

  it('a bus whose own position is over 120 s old, in a fresh feed, is stale', () => {
    const vehicles: VehiclePositionsFeed = {
      ...MON.vehicles,
      vehicles: MON.vehicles.vehicles.map((v) =>
        v.tripId === '2314261' ? { ...v, timestamp: at('2026-11-30T23:45:00Z') } : v,
      ),
    };
    expect(vehicleForLeg(leg('2314261', '2026-11-30'), { ...MON, vehicles }, now, null)).toEqual({
      kind: 'none',
      reason: 'position_stale',
    });
    // Without its own time, the feed's time is used.
    const untimed: VehiclePositionsFeed = {
      ...MON.vehicles,
      vehicles: MON.vehicles.vehicles.map((v) => ({ ...v, timestamp: null })),
    };
    const v = vehicleForLeg(leg('2314261', '2026-11-30'), { ...MON, vehicles: untimed }, now, null);
    expect(v).toMatchObject({ kind: 'live', ageSecs: 26 });
  });

  it('no feed received: says so', () => {
    expect(
      vehicleForLeg(leg('2314261', '2026-11-30'), { ...MON, vehicles: null }, now, null),
    ).toEqual({
      kind: 'none',
      reason: 'feed_unavailable',
    });
  });

  it('a cancelled trip is cancelled, even if a bus still shows it', () => {
    const now2 = at('2026-12-02T21:09:20Z');
    const l = leg('2317824', '2026-12-02', 'X', 1, 5);
    expect(vehicleForLeg(l, CANCEL, now2, null)).toEqual({ kind: 'none', reason: 'canceled' });
    const first = CANCEL.vehicles.vehicles[0];
    if (first === undefined) throw new Error('fixture changed');
    const shown: VehiclePositionsFeed = {
      ...CANCEL.vehicles,
      vehicles: [{ ...first, tripId: '2317824', startDate: date('2026-12-02') }],
    };
    expect(vehicleForLeg(l, { ...CANCEL, vehicles: shown }, now2, null)).toEqual({
      kind: 'none',
      reason: 'canceled',
    });
  });

  it('after midnight: the bus carries the calendar date, matched to the service date', () => {
    const now2 = at('2026-12-02T05:06:30Z');
    const v = vehicleForLeg(leg('2314235', '2026-12-01', 'TRAFHUD2', 1, 3), LATE, now2, null);
    expect(v).toMatchObject({ kind: 'live', ageSecs: 17 });
    if (v.kind !== 'live') throw new Error('not live');
    expect(v.lat).toBeCloseTo(42.99617, 5);
    // The next day's run of the same trip id is not this bus.
    expect(vehicleForLeg(leg('2314235', '2026-12-02', 'TRAFHUD2', 1, 3), LATE, now2, null)).toEqual(
      {
        kind: 'none',
        reason: 'not_tracked',
      },
    );
  });

  it('a stale Trip Updates feed is not used to move a date or cancel a trip', () => {
    const tripUpdates: TripUpdatesFeed = {
      ...LATE.tripUpdates,
      timestamp: at('2026-12-02T05:00:00Z'),
    };
    const now2 = at('2026-12-02T05:06:30Z');
    expect(
      vehicleForLeg(
        leg('2314235', '2026-12-01', 'TRAFHUD2', 1, 3),
        { ...LATE, tripUpdates },
        now2,
        null,
      ),
    ).toEqual({ kind: 'none', reason: 'not_tracked' });
  });
});

describe('legPath', () => {
  const tt = timetableOn(
    indexFeed(parseStaticZip(read('2026-11-30/static.zip'))),
    date('2026-11-30'),
  );

  it('the stops from boarding to alighting, in order, with their positions', () => {
    const path = legPath(tt, leg('2314261', '2026-11-30'));
    expect(path?.map((p) => p.stopId)).toEqual(['ARGYMAL2', 'DUNDCLK4', 'DUNDBEA2', 'DUNDTHR']);
    expect(path?.[1]).toEqual({ stopId: 'DUNDCLK4', lat: 43.004671, lon: -81.176482 });
    expect(path?.at(-1)).toEqual({ stopId: 'DUNDTHR', lat: 43.001981, lon: -81.186037 });
  });

  it('null for a trip the timetable does not run that day', () => {
    expect(legPath(tt, leg('2314261', '2026-12-01'))).toBeNull();
    expect(legPath(tt, leg('no-such-trip', '2026-11-30'))).toBeNull();
  });
});

// A bus finishing its previous trip (DECISIONS 2026-12-08). ltc/2026-11-30, 23:47:38Z snapshot:
// Trip Updates name bus 3347 (`vehicle.id`) for 2314155 (route 02, NATSCI 19:42 Toronto) and for
// 2314261; Vehicle Positions show 3347 on 2314261 only. trips.txt: both in block 114366; 2314261
// starts 18:32, 2314155 starts 19:42, 2314265 (same block) 20:28; 2314157 (20:44) is block
// 114363 and 2314260 (18:07) block 114371.
describe('vehicleForLeg: the named bus finishing its previous trip', () => {
  const now = at('2026-11-30T23:47:40Z');
  const tt = timetableOn(
    indexFeed(parseStaticZip(read('2026-11-30/static.zip'))),
    date('2026-11-30'),
  );
  const next = leg('2314155', '2026-11-30', 'NATSCI', 1, 5);
  const bus3347 = MON.vehicles.vehicles.find((v) => v.vehicleId === '3347');
  if (bus3347 === undefined) throw new Error('fixture changed');
  const withVehicles = (vehicles: VehiclePositionsFeed['vehicles']) => ({
    ...MON,
    vehicles: { ...MON.vehicles, vehicles },
  });
  const others = MON.vehicles.vehicles.filter((v) => v.vehicleId !== '3347');

  it('Trip Updates carry the bus id for the next trip', () => {
    const named = MON.tripUpdates.trips.filter((t) => t.vehicleId === '3347').map((t) => t.tripId);
    expect(named.sort()).toEqual(['2314155', '2314261']);
    expect(MON.tripUpdates.trips.find((t) => t.tripId === '2314157')?.vehicleId).toBeUndefined();
  });

  it('shows that bus, labelled as on its previous trip', () => {
    const v = vehicleForLeg(next, MON, now, tt);
    expect(v).toMatchObject({ kind: 'live', onTrip: 'previous_trip', bearing: 344, ageSecs: 41 });
    if (v.kind !== 'live') throw new Error('not live');
    expect(v.lat).toBeCloseTo(43.002159, 5);
    expect(v.lon).toBeCloseTo(-81.17347, 5);
  });

  it('a bus on our own trip comes first', () => {
    const onOurs = { ...bus3347, vehicleId: '9999', tripId: '2314155', lat: 43.01, lon: -81.27 };
    const v: LegVehicle = vehicleForLeg(next, withVehicles([...others, bus3347, onOurs]), now, tt);
    expect(v).toMatchObject({ kind: 'live', onTrip: 'this_trip', lat: 43.01, lon: -81.27 });
    // Order in the feed does not matter.
    expect(vehicleForLeg(next, withVehicles([onOurs, bus3347, ...others]), now, tt)).toMatchObject({
      onTrip: 'this_trip',
      lat: 43.01,
    });
  });

  it('no bus named for the trip, or the named bus not in Vehicle Positions: not tracked', () => {
    expect(vehicleForLeg(leg('2314157', '2026-11-30', 'NATSCI', 1, 5), MON, now, tt)).toEqual({
      kind: 'none',
      reason: 'not_tracked',
    });
    expect(vehicleForLeg(next, withVehicles(others), now, tt)).toEqual({
      kind: 'none',
      reason: 'not_tracked',
    });
  });

  it('the named bus on a later trip of the block, or another block, is not shown', () => {
    for (const tripId of ['2314265', '2314157', '2314260']) {
      expect(
        vehicleForLeg(next, withVehicles([...others, { ...bus3347, tripId }]), now, tt),
      ).toEqual({ kind: 'none', reason: 'not_tracked' });
    }
  });

  it('without a timetable to check the block, it is not shown', () => {
    expect(vehicleForLeg(next, MON, now, null)).toEqual({ kind: 'none', reason: 'not_tracked' });
  });

  it('a stale position, or stale Trip Updates, is no position', () => {
    const old = { ...bus3347, timestamp: at('2026-11-30T23:45:00Z') };
    expect(vehicleForLeg(next, withVehicles([...others, old]), now, tt)).toEqual({
      kind: 'none',
      reason: 'position_stale',
    });
    const tripUpdates: TripUpdatesFeed = {
      ...MON.tripUpdates,
      timestamp: at('2026-11-30T23:45:00Z'),
    };
    expect(vehicleForLeg(next, { ...MON, tripUpdates }, now, tt)).toEqual({
      kind: 'none',
      reason: 'not_tracked',
    });
  });

  it('our trip cancelled: cancelled, whichever bus was named', () => {
    const tripUpdates: TripUpdatesFeed = {
      ...MON.tripUpdates,
      trips: MON.tripUpdates.trips.map((t) =>
        t.tripId === '2314155' ? { ...t, relationship: 'CANCELED' as const } : t,
      ),
    };
    expect(vehicleForLeg(next, { ...MON, tripUpdates }, now, tt)).toEqual({
      kind: 'none',
      reason: 'canceled',
    });
    // The same trip id on another service date is another trip: not cancelled by this one.
    const tomorrow = leg('2314155', '2026-12-01', 'NATSCI', 1, 5);
    expect(vehicleForLeg(tomorrow, { ...MON, tripUpdates }, now, tt)).toEqual({
      kind: 'none',
      reason: 'not_tracked',
    });
  });
});
