import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { directOptions, legOnTrip, searchOptions, transferOptions, type Option } from './search.ts';
import { parseStaticZip } from './static.ts';
import { indexFeed, timetableOn } from './timetable.ts';

const date = (s: string) => Temporal.PlainDate.from(s);
const hms = (h: number, m = 0, s = 0) => h * 3600 + m * 60 + s;

const feed = parseStaticZip(
  new Uint8Array(
    readFileSync(new URL('../../../data/fixtures/ltc/2026-11-25/static.zip', import.meta.url)),
  ),
);
const index = indexFeed(feed);
const monday = timetableOn(index, date('2026-11-30'));

const summary = (o: Option) =>
  o.legs.map((l) => `${l.tripId} ${l.fromStopId}→${l.toStopId}`).join(' + ');

describe('directOptions (route 2 westbound, Dundas at Adelaide → Natural Science)', () => {
  const home = { stopId: 'DUNDADE2', walkMin: 4 };
  const campus = { stopId: 'NATSCI', walkMin: 3 };
  const options = directOptions(monday, home, campus);

  it('finds every trip in the window, each once, from the raw stop_times', () => {
    // Every trip serving DUNDADE2 then NATSCI that departs 08:00–09:30 on Monday 2026-11-30
    // (services 2 and 11802), from stop_times.txt:
    //   2394464 8:04 → 8:30 · 2314239 8:08 → 8:34 · 2314204 8:23 → 8:49 · 2394463 8:33 → 9:00
    //   2314240 8:38 → 9:04 · 2314205 8:52 → 9:19 · 2394465 9:03 → 9:30 · 2314241 9:07 → 9:34
    //   2314206 9:22 → 9:49
    const window = options
      .filter((o) => o.legs[0].departSecs >= hms(8) && o.legs[0].departSecs <= hms(9, 30))
      .map((o) => o.legs[0].tripId)
      .sort();
    expect(window).toEqual(
      [
        '2394464',
        '2314239',
        '2314204',
        '2394463',
        '2314240',
        '2314205',
        '2394465',
        '2314241',
        '2314206',
      ].sort(),
    );
  });

  it('fills the leg and the door-to-door times', () => {
    // 2314240, 8:38:00, 8:38:00,DUNDADE2,37,,0,0,1
    // 2314240, 9:04:00, 9:04:00,NATSCI,59,,1,0,1
    const o = options.find((x) => x.legs[0].tripId === '2314240');
    expect(o).toMatchObject({
      kind: 'direct',
      from: home,
      to: campus,
      leaveSecs: hms(8, 34),
      doorArrivalSecs: hms(9, 7),
    });
    expect(o?.legs[0]).toMatchObject({
      routeId: '02',
      fromStopId: 'DUNDADE2',
      toStopId: 'NATSCI',
      fromSeq: 37,
      toSeq: 59,
      departSecs: hms(8, 38),
      arriveSecs: hms(9, 4),
      departGtfsSecs: hms(8, 38),
      arriveGtfsSecs: hms(9, 4),
    });
    expect(o?.legs[0].serviceDate.toString()).toBe('2026-11-30');
  });

  it('finds nothing in the wrong direction (stop_sequence must increase)', () => {
    // Westbound trips end at NATSCI (pickup_type 1); eastbound trips start there but never
    // call at DUNDADE2 (the eastbound stop is DUNDADE1).
    expect(directOptions(monday, campus, home)).toEqual([]);
  });

  it('never boards or alights where pickup/drop-off type is 1', () => {
    // SOUTERNE is only ever served with pickup_type 1 and drop_off_type 1, e.g.
    //   2314953,17:53:00,17:53:00,SOUTERNE,12,,1,1,1  (the stop before it: ERNEMUR1)
    //   2314828, 5:56:00, 5:56:00,SOUTERNE,1,,1,1,1  (the stop after it: JALNERN3)
    expect(
      directOptions(monday, { stopId: 'ERNEMUR1', walkMin: 0 }, { stopId: 'SOUTERNE', walkMin: 0 }),
    ).toEqual([]);
    expect(
      directOptions(monday, { stopId: 'SOUTERNE', walkMin: 0 }, { stopId: 'JALNERN3', walkMin: 0 }),
    ).toEqual([]);
  });

  it('returns nothing for an unknown stop', () => {
    expect(directOptions(monday, { stopId: 'NOPE', walkMin: 0 }, campus)).toEqual([]);
  });

  it('never offers a ride from a stop to itself', () => {
    expect(directOptions(monday, home, { stopId: 'DUNDADE2', walkMin: 0 })).toEqual([]);
  });
});

describe('transferOptions (route 4 → route 2 downtown)', () => {
  // Home on route 4 northbound; only route 2 reaches NATSCI. Route 4's only stop within
  // 150 m of a westbound route 2 stop is RICHQUEE → QUEERIC1 (56 m).
  const home = { stopId: 'EDENVERU', walkMin: 5 };
  const campus = { stopId: 'NATSCI', walkMin: 3 };
  const options = transferOptions(monday, home, campus);
  const forTrip = (tripId: string) => options.filter((o) => o.legs[0].tripId === tripId);

  it('has no direct option', () => {
    expect(directOptions(monday, home, campus)).toEqual([]);
  });

  it('transfers to the earliest-arriving connection, walking to a stop within 150 m', () => {
    // 2314904, 9:20:25,EDENVERU,11 → 2314904, 9:37:00,RICHQUEE,30
    // first route 2 from QUEERIC1 at or after 9:41: 2314242, 9:45:00,QUEERIC1,44 → 10:04 NATSCI
    const [o] = forTrip('2314904');
    expect(forTrip('2314904')).toHaveLength(1);
    expect(o && summary(o)).toBe('2314904 EDENVERU→RICHQUEE + 2314242 QUEERIC1→NATSCI');
    expect(o).toMatchObject({
      kind: 'transfer',
      leaveSecs: hms(9, 20, 25) - 5 * 60,
      doorArrivalSecs: hms(10, 4) + 3 * 60,
    });
    expect(o?.legs[1]).toMatchObject({ departSecs: hms(9, 45), arriveSecs: hms(10, 4) });
  });

  it('allows exactly 4 minutes between arrival and departure', () => {
    // 2314906, 9:07:00,RICHQUEE → 2394465, 9:11:00,QUEERIC1 (exactly 240 s) → 9:30 NATSCI.
    // The next one, 2314241 at 9:15, would arrive 9:34.
    const [o] = forTrip('2314906');
    expect(o && summary(o)).toBe('2314906 EDENVERU→RICHQUEE + 2394465 QUEERIC1→NATSCI');
  });

  it('is found by searchOptions alongside direct options', () => {
    const all = searchOptions(monday, [home], [campus]);
    expect(all.some((o) => o.kind === 'transfer' && o.legs[0].tripId === '2314904')).toBe(true);
    expect(all.every((o) => o.kind === 'transfer')).toBe(true);
  });

  it('drops a transfer made at one of the origin stops: boarding there directly is an option', () => {
    // With QUEERIC1 also a home stop, "route 4 to RICHQUEE, walk to QUEERIC1, route 2" is
    // pointless: route 2 from QUEERIC1 is offered directly.
    const all = searchOptions(monday, [home, { stopId: 'QUEERIC1', walkMin: 5 }], [campus]);
    expect(all.some((o) => o.kind === 'direct' && o.legs[0].fromStopId === 'QUEERIC1')).toBe(true);
    expect(all.filter((o) => o.kind === 'transfer')).toEqual([]);
  });

  it('drops a transfer whose first bus already reaches a destination stop', () => {
    // With RICHQUEE also a destination, getting off there is the direct option.
    const all = searchOptions(monday, [home], [campus, { stopId: 'RICHQUEE', walkMin: 2 }]);
    expect(all.some((o) => o.kind === 'direct' && o.legs[0].toStopId === 'RICHQUEE')).toBe(true);
    expect(all.filter((o) => o.kind === 'transfer')).toEqual([]);
  });
});

describe('transferOptions (route 10 → route 2 at Highbury and Dundas)', () => {
  const home = { stopId: 'HUROVES1', walkMin: 2 };
  const campus = { stopId: 'NATSCI', walkMin: 3 };
  const options = transferOptions(monday, home, campus);
  const forTrip = (tripId: string) => options.find((o) => o.legs[0].tripId === tripId);

  it('rejects a 3-minute connection and takes the next one', () => {
    // 2394476, 8:21:00,HIGBDUN2 (route 10). Route 2 2394463 leaves HIGBDUN2 at 8:24:06
    // (3 min 6 s: too tight) → next 2314240 8:30:11 → 9:04:00 NATSCI.
    // Via HIGBBEA2 8:22:27 → FLORHIG2 (119 m): 2394463 8:25:00 also too tight; 2314240 8:31.
    const o = forTrip('2394476');
    expect(o && summary(o)).toBe('2394476 HUROVES1→HIGBDUN2 + 2314240 HIGBDUN2→NATSCI');
  });

  it('prefers the same-stop transfer when a walk to a nearby stop arrives at the same time', () => {
    // 2316356 reaches HIGBDUN2 8:23:00 and HIGBBEA2 8:24:05. Both connect to 2314240
    // (HIGBDUN2 8:30:11, FLORHIG2 8:31:00), arriving NATSCI 9:04:00.
    const o = forTrip('2316356');
    expect(o && summary(o)).toBe('2316356 HUROVES1→HIGBDUN2 + 2314240 HIGBDUN2→NATSCI');
  });
});

describe('transferOptions (same route)', () => {
  it('never transfers between two trips of the same route', () => {
    // Only route 2 serves both stops; changing from one route 2 bus to another is never
    // offered (ride the second bus from home instead).
    const o = transferOptions(
      monday,
      { stopId: 'DUNDADE2', walkMin: 4 },
      { stopId: 'NATSCI', walkMin: 3 },
    );
    expect(o).toEqual([]);
  });
});

describe('legOnTrip (a ride on one named trip, for the map; real stop_times)', () => {
  it('builds the same leg the search finds for that trip', () => {
    // 2314240: DUNDADE2 seq 37 at 8:38:00, NATSCI seq 59 at 9:04:00 (stop_times.txt).
    const l = legOnTrip(monday, '2314240', date('2026-11-30'), 'DUNDADE2', 'NATSCI');
    expect(l).toEqual(
      directOptions(
        monday,
        { stopId: 'DUNDADE2', walkMin: 0 },
        { stopId: 'NATSCI', walkMin: 0 },
      ).find((o) => o.legs[0].tripId === '2314240')?.legs[0],
    );
    expect(l).toMatchObject({ routeId: '02', fromSeq: 37, toSeq: 59, departSecs: hms(8, 38) });
  });

  it('is null for stops in the wrong order, a stop the trip does not call at, or another trip', () => {
    const mon = date('2026-11-30');
    expect(legOnTrip(monday, '2314240', mon, 'NATSCI', 'DUNDADE2')).toBeNull();
    // BONADUND is seq 1 (boarding and alighting allowed): before DUNDADE2, so not a ride.
    expect(legOnTrip(monday, '2314240', mon, 'DUNDADE2', 'BONADUND')).toBeNull();
    expect(legOnTrip(monday, '2314240', mon, 'BONADUND', 'DUNDADE2')).not.toBeNull();
    expect(legOnTrip(monday, '2314240', mon, 'DUNDADE2', 'DUNDADE2')).toBeNull();
    expect(legOnTrip(monday, '2314240', mon, 'DUNDADE2', 'WHOKMANB')).toBeNull();
    expect(legOnTrip(monday, '2314240', mon, 'NOSUCHSTOP', 'NATSCI')).toBeNull();
    expect(legOnTrip(monday, 'NOSUCHTRIP', mon, 'DUNDADE2', 'NATSCI')).toBeNull();
  });

  it('is null on a service date the trip does not run, or one this timetable does not hold', () => {
    // Service 2 runs weekdays only; Monday's timetable holds Sunday's and Monday's trips.
    expect(legOnTrip(monday, '2314240', date('2026-11-29'), 'DUNDADE2', 'NATSCI')).toBeNull();
    expect(legOnTrip(monday, '2314240', date('2026-12-01'), 'DUNDADE2', 'NATSCI')).toBeNull();
  });

  it('respects pickup_type and drop_off_type 1', () => {
    // 2314954 ends at SOUTERNE seq 8 with drop_off_type 1; 2314828 starts there with
    // pickup_type 1 (stop_times.txt).
    const mon = date('2026-11-30');
    expect(legOnTrip(monday, '2314954', mon, 'JALNBRA1', 'ERNEJAL1')).not.toBeNull();
    expect(legOnTrip(monday, '2314954', mon, 'JALNBRA1', 'SOUTERNE')).toBeNull();
    expect(legOnTrip(monday, '2314828', mon, 'JALNERN3', 'JALNBEE2')).not.toBeNull();
    expect(legOnTrip(monday, '2314828', mon, 'SOUTERNE', 'JALNBEE2')).toBeNull();
  });

  it("finds the previous service day's trip running after midnight", () => {
    // 2314952 (service 2) runs at 25:18–25:25 on Monday's service date, i.e. early Tuesday.
    const tuesday = timetableOn(index, date('2026-12-01'));
    const l = legOnTrip(tuesday, '2314952', date('2026-11-30'), 'WHOKMASB', 'ERNEMUR1');
    expect(l).toMatchObject({ serviceDate: date('2026-11-30'), fromSeq: 1, toSeq: 11 });
    expect(l?.departSecs).toBe(hms(1, 18));
  });
});
