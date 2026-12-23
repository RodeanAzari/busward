import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ScheduleItem } from './day.ts';
import { planDay, type Commute, type PlannedOption } from './plan.ts';
import { decodeAlerts, isActive } from './rt-alerts.ts';
import { decodeTripUpdates, type TripUpdatesFeed } from './rt.ts';
import { withoutSkippedStops } from './skipped-stops.ts';
import { parseStaticZip } from './static.ts';
import { canAlight, canBoard, indexFeed, timetableOn, type Timetable } from './timetable.ts';

// Real captures on the LTC schedule in force 2026-11-29 to 2027-02-06, routes 02 and 13.
// `ltc/2026-12-23-night` was taken at 03:32 Toronto, half an hour after planning runs.
// Expected buses were read from the raw stop_times.txt rows quoted below, not from this code.
const LTC = new URL('../../../data/fixtures/ltc/', import.meta.url);
const bytes = (path: string) => new Uint8Array(readFileSync(new URL(path, LTC)));
const snapshots = (set: string) => readdirSync(new URL(`${set}/rt/`, LTC)).sort();
const tripUpdates = (set: string, i = 0) =>
  decodeTripUpdates(bytes(`${set}/rt/${snapshots(set).at(i) ?? ''}/tripUpdates.pb`));

const index = indexFeed(parseStaticZip(bytes('2026-12-23-night/static.zip')));
const day = (s: string) => timetableOn(index, Temporal.PlainDate.from(s));
const WED = day('2026-12-23');
const NIGHT = tripUpdates('2026-12-23-night');

const visit = (tt: Timetable, tripId: string, stopId: string) => {
  const v = tt.visits
    .get(stopId)
    ?.find((x) => x.trip.trip.tripId === tripId && x.trip.serviceDate.equals(tt.date));
  if (v === undefined) throw new Error(`no ${tripId} at ${stopId}`);
  return v;
};
const usable = (tt: Timetable, tripId: string, stopId: string) => {
  const { stopTime } = visit(tt, tripId, stopId);
  return { board: canBoard(stopTime), alight: canAlight(stopTime) };
};

describe('withoutSkippedStops on the real 03:32 feed', () => {
  const served = withoutSkippedStops(WED, NIGHT);

  it('is taken while no bus runs, on a feed listing the day ahead', () => {
    expect(NIGHT.timestamp.toZonedDateTimeISO('America/Toronto').toString()).toBe(
      '2026-12-23T03:32:34-05:00[America/Toronto]',
    );
    expect(new Set(NIGHT.trips.map((t) => t.startDate.toString()))).toEqual(
      new Set(['2026-12-23']),
    );
    expect(NIGHT.trips.every((t) => !t.hasVehicle)).toBe(true);
  });

  it('closes a skipped stop to boarding and alighting, and leaves the trip’s other stops', () => {
    // 2317795 (13 northbound) skips WELLWAT1 for the Wellington Road works, not WELLWIL1.
    expect(usable(WED, '2317795', 'WELLWAT1')).toEqual({ board: true, alight: true });
    expect(usable(served, '2317795', 'WELLWAT1')).toEqual({ board: false, alight: false });
    expect(usable(served, '2317795', 'WELLWIL1')).toEqual({ board: true, alight: true });
  });

  it('agrees through the trip and through the stop, which the search reads in turn', () => {
    const v = visit(served, '2317795', 'WELLWAT1');
    expect(v.trip.stopTimes[v.index]).toBe(v.stopTime);
    expect(visit(served, '2317795', 'WELLWIL1').trip).toBe(v.trip);
    expect(served.trips).toContain(v.trip);
    expect(served.trips).toHaveLength(WED.trips.length);
  });

  it('changes exactly the stops the feed marks SKIPPED, no more', () => {
    const inFeed = NIGHT.trips.flatMap((t) =>
      t.stops.filter((s) => s.skipped).map((s) => `${t.tripId}|${String(s.stopSequence)}`),
    );
    const closed = served.trips.flatMap((t, i) =>
      t.stopTimes
        .filter((st, j) => st !== WED.trips[i]?.stopTimes[j])
        .map((st) => `${t.trip.tripId}|${String(st.stopSequence)}`),
    );
    expect(inFeed.length).toBeGreaterThan(600);
    expect(closed.sort()).toEqual(inFeed.sort());
  });

  it('does not touch the shared timetable', () => {
    expect(usable(WED, '2317795', 'WELLWAT1')).toEqual({ board: true, alight: true });
  });

  it('ignores a skip that belongs to another service date', () => {
    // The same trip ids run on Tuesday; Wednesday's detour says nothing about them.
    const tuesday = day('2026-12-22');
    expect(withoutSkippedStops(tuesday, NIGHT)).toBe(tuesday);
  });

  it('returns the timetable itself when nothing is skipped', () => {
    const nothing: TripUpdatesFeed = { ...NIGHT, trips: [] };
    expect(withoutSkippedStops(WED, nothing)).toBe(WED);
  });
});

describe('cancelled trips and reopened stops', () => {
  // LTC lists every stop of a cancelled trip as SKIPPED; GTFS-RT also allows no stop list.
  it.each(['as LTC sends it', 'without a stop list'])(
    'closes every stop of a cancelled trip, %s',
    (how) => {
      const real = tripUpdates('2026-12-02-cancel', -1);
      const canceled = real.trips.find((t) => t.relationship === 'CANCELED');
      if (canceled === undefined) throw new Error('fixture has no cancelled trip');
      const feed =
        how === 'as LTC sends it' ? real : { ...real, trips: [{ ...canceled, stops: [] }] };
      const served = withoutSkippedStops(day('2026-12-02'), feed);
      const trip = served.trips.find(
        (t) => t.trip.tripId === canceled.tripId && t.serviceDate.equals(canceled.startDate),
      );
      expect(trip?.stopTimes.some((st) => canBoard(st) || canAlight(st))).toBe(false);
    },
  );

  it('uses DUNDWEL2 again once buses serve it, though the closure alert is still up', () => {
    // 2026-12-02: 14:59 every route 02 bus skips DUNDWEL2; at 17:15 none does. Alert 62235
    // (NO_SERVICE, open-ended, "Dundas at Wellington WB … closed") is active both times.
    const wed = day('2026-12-02');
    const at = (set: string, i: number) => withoutSkippedStops(wed, tripUpdates(set, i));
    const boardable = (tt: Timetable, tripId: string) => usable(tt, tripId, 'DUNDWEL2').board;
    expect(boardable(at('2026-12-02-skip', 0), '2314265')).toBe(false);
    expect(boardable(at('2026-12-02-layover', -1), '2314265')).toBe(true);
    for (const set of ['2026-12-02-skip', '2026-12-02-layover']) {
      const feed = decodeAlerts(bytes(`${set}/rt/${snapshots(set).at(-1) ?? ''}/alerts.pb`));
      const a = feed.alerts.find((x) => x.id === '62235');
      expect(a).toMatchObject({ effect: 'NO_SERVICE', stopIds: ['DUNDWEL2'] });
      expect(a && isActive(a, feed.timestamp)).toBe(true);
    }
  });
});

describe('planDay around skipped stops (Wednesday 2026-12-23, class 9:50 → target 9:40)', () => {
  // Route 13 northbound to DELAHALL (walk 6):
  //   2317794  WELLWIL1  8:48:46, WELLWAT1  8:50:28 → DELAHALL 9:17
  //   2317795  WELLWIL1  8:58:56, WELLWAT1  9:00:32 → DELAHALL 9:27  door 9:33  ← latest by 9:40
  //   2317796  WELLWIL1  9:14:18, WELLWAT1  9:15:42 → DELAHALL 9:42  (too late)
  // Every one skips WELLWAT1 that day (alert 56206: use a temporary stop).
  const hm = (h: number, m: number) => (h * 60 + m) * 60;
  const lecture: ScheduleItem = {
    id: 'lec',
    buildingCode: 'X',
    weekdays: [3],
    startSecs: hm(9, 50),
    endSecs: hm(11, 0),
    firstDate: Temporal.PlainDate.from('2026-12-23'),
    lastDate: Temporal.PlainDate.from('2026-12-23'),
    intervalWeeks: 1,
    exdates: [],
    kind: 'custom',
  };
  const plan = (homes: { stopId: string; walkMin: number }[], served?: Timetable) =>
    planDay(
      WED,
      {
        items: [lecture],
        calendar: {
          terms: [{ start: lecture.firstDate, end: lecture.lastDate }],
          closures: [],
        },
        overrides: { skips: [], pausedUntil: null },
        homes,
        campusStops: new Map([['X', [{ stopId: 'DELAHALL', walkMin: 6 }]]]),
        buildings: new Map(),
        settings: { arriveBufferMin: 10, homeGapMin: 180 },
      },
      served,
    ).commutes;
  const primary = (c: Commute | undefined): PlannedOption => {
    if (c?.kind !== 'outbound' || c.status !== 'PLANNED') throw new Error('not planned');
    return c.primary;
  };
  const boards = (o: PlannedOption | undefined) => [o?.legs[0]?.tripId, o?.legs[0]?.fromStopId];
  const NEAR = { stopId: 'WELLWAT1', walkMin: 2 };
  const FAR = { stopId: 'WELLWIL1', walkMin: 5 };
  const served = withoutSkippedStops(WED, NIGHT);

  it('boards at the student’s other home stop when the nearer one is skipped', () => {
    expect(boards(primary(plan([NEAR, FAR])[0]))).toEqual(['2317795', 'WELLWAT1']);
    expect(boards(primary(plan([NEAR, FAR], served)[0]))).toEqual(['2317795', 'WELLWIL1']);
  });

  it('offers no backup or safe option from the skipped stop either', () => {
    const c = plan([NEAR, FAR], served)[0];
    if (c?.kind !== 'outbound' || c.status !== 'PLANNED') throw new Error('not planned');
    expect(boards(c.backup?.option)).toEqual(['2317796', 'WELLWIL1']);
    expect(boards(c.safe ?? undefined)).toEqual(['2317794', 'WELLWIL1']);
  });

  it('keeps the ordinary plan, not NO_ROUTE, when the skipped stop is the only one', () => {
    // Only a planned commute is monitored, and the stop may reopen before the trip.
    expect(plan([NEAR], served)).toEqual(plan([NEAR]));
    expect(boards(primary(plan([NEAR], served)[0]))).toEqual(['2317795', 'WELLWAT1']);
  });

  it('still says NO_ROUTE when there is no bus either way', () => {
    // Home at the campus stop itself: no trip boards and alights at DELAHALL.
    const c = plan([{ stopId: 'DELAHALL', walkMin: 1 }], served);
    expect(c.map((x) => x.status)).toEqual(['NO_ROUTE', 'NO_ROUTE']);
  });
});
