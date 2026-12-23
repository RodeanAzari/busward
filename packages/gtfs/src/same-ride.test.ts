import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sameRides, type Ride } from './same-ride.ts';
import { parseStaticZip } from './static.ts';
import { indexFeed, timetableOn } from './timetable.ts';

// Real LTC schedule from 2026-11-29 (routes 02, 13). Rides quoted from the raw stop_times.txt.
const index = indexFeed(
  parseStaticZip(
    new Uint8Array(
      readFileSync(new URL('../../../data/fixtures/ltc/2026-11-30/static.zip', import.meta.url)),
    ),
  ),
);
const date = (s: string) => Temporal.PlainDate.from(s);
const at = (iso: string) => Temporal.Instant.from(iso);
const MON = timetableOn(index, date('2026-11-30'));
// 2314261, 19:03:00, DUNDADE2, 37 → 19:27:00, NATSCI, 59
const RIDE: Ride = {
  routeId: '02',
  serviceDate: date('2026-11-30'),
  fromStopId: 'DUNDADE2',
  toStopId: 'NATSCI',
  departAt: at('2026-11-30T19:03:00-05:00'),
  arriveAt: at('2026-11-30T19:27:00-05:00'),
};
const minute = { minutes: 1 };

describe('sameRides', () => {
  it('finds the one trip that makes the ride, with its stop_sequences', () => {
    expect(sameRides(MON, RIDE)).toEqual([{ tripId: '2314261', fromSeq: 37, toSeq: 59 }]);
  });

  it.each<[string, Partial<Ride>]>([
    ['route', { routeId: '13' }],
    ['service date', { serviceDate: date('2026-11-29') }],
    ['boarding stop', { fromStopId: 'DUNDWEL2' }],
    ['alighting stop', { toStopId: 'QUEERIC1' }],
    ['departure', { departAt: RIDE.departAt.add(minute) }],
    ['arrival', { arriveAt: RIDE.arriveAt.add(minute) }],
    ['stop (unknown in this version)', { fromStopId: 'NOWHERE' }],
  ])('is not the same ride with another %s', (_, change) => {
    expect(sameRides(MON, { ...RIDE, ...change })).toEqual([]);
  });

  it('is not the same ride backwards', () => {
    const back = { fromStopId: RIDE.toStopId, toStopId: RIDE.fromStopId };
    expect(sameRides(MON, { ...RIDE, ...back })).toEqual([]);
  });

  it('returns both when LTC runs two trips at the same time', () => {
    // 2317720 and 2317721 (13): WELLBRA2 8:27:15 → WHITOMA1 8:28:00.
    const twice: Ride = {
      ...RIDE,
      routeId: '13',
      fromStopId: 'WELLBRA2',
      toStopId: 'WHITOMA1',
      departAt: at('2026-11-30T08:27:15-05:00'),
      arriveAt: at('2026-11-30T08:28:00-05:00'),
    };
    expect(
      sameRides(MON, twice)
        .map((r) => r.tripId)
        .sort(),
    ).toEqual(['2317720', '2317721']);
  });

  it('finds a ride after midnight by its service date, from that day or the next', () => {
    // 2314272, 25:13:00, DUNDADE2 → 25:27:00, NATSCI: Monday's service, Tuesday 01:13.
    const late: Ride = {
      ...RIDE,
      departAt: at('2026-12-01T01:13:00-05:00'),
      arriveAt: at('2026-12-01T01:27:00-05:00'),
    };
    const tuesday = timetableOn(index, date('2026-12-01'));
    for (const tt of [MON, tuesday]) {
      expect(sameRides(tt, late).map((r) => r.tripId)).toEqual(['2314272']);
    }
  });
});
