import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { stopProgress } from './progress.ts';
import { decodeTripUpdates, type TripUpdatesFeed } from './rt.ts';
import { parseStaticZip } from './static.ts';
import { indexFeed, timetableOn } from './timetable.ts';
import type { LegRef } from './vehicle.ts';

// Real snapshots. Expected values were read from the decoded Trip Updates and the zip's
// stop_times.txt with a throwaway script and unzip, not from this code. Times UTC (Toronto + 5 h).
//
// ltc/2026-11-30, 23:47:38Z snapshot, Trip Updates header 23:47:14Z, bus 3347 on 2314261:
//   2314261 (02): seqs 1–16 not listed; 17 ARGYMAL2 dep 23:49:59 (timetable 23:48:00, a timed
//     wait); 29 FLORKEL2 dep 23:58:15 (timetable 23:58:18); 30 FLOREGE2 SKIPPED; 31 TEGEDUN1
//     dep 23:59:21 (timetable 23:59:37).
//   2314260 (02), bus 3623: seqs 1–5 still listed, timed 23:12–23:14 (before the header); 41
//     DUNDWAT2 dep 23:46:44 (before the header); 42 DUNDWEL2 SKIPPED; 43 QUEECLAR 23:48:16;
//     44 QUEERIC1 dep 23:49:23 (timetable 23:45:00).
//   2314155 (02): bus 3347 named, still on 2314261; NATSCI seq 1 dep 00:42:00 (= timetable).
//   2314157 (02): no bus named; NATSCI seq 1 at its timetable time, 01:44:00.
// ltc/2026-12-02-cancel, 21:09:09Z snapshot: 2317824 (13) CANCELED; WELLBRA1 is its seq 2.

const read = (path: string) =>
  new Uint8Array(readFileSync(new URL(`../../../data/fixtures/ltc/${path}`, import.meta.url)));
const at = (iso: string) => Temporal.Instant.from(iso);
const date = (d: string) => Temporal.PlainDate.from(d);

const TT = timetableOn(
  indexFeed(parseStaticZip(read('2026-11-30/static.zip'))),
  date('2026-11-30'),
);
const TU = decodeTripUpdates(read('2026-11-30/rt/2026-11-30T23-47-38Z/tripUpdates.pb'));
const NOW = at('2026-11-30T23:47:40Z');

const leg = (tripId: string, fromStopId: string, fromSeq: number, serviceDate = '2026-11-30') =>
  ({ tripId, serviceDate: date(serviceDate), fromStopId, fromSeq, toSeq: 59 }) satisfies LegRef;
const iso = (i: Temporal.Instant | undefined) => i?.toString();

describe('stopProgress with the bus on our trip', () => {
  it('counts the stops left to the boarding stop, from the next stop the bus reaches', () => {
    const p = stopProgress(TT, leg('2314261', 'FLORKEL2', 29), TU, NOW, true);
    // Bus waiting at ARGYMAL2 (seq 17) until 23:49:59: seqs 17–29, 13 stops.
    expect(p).toMatchObject({ boarding: 'upcoming', nextStopId: 'ARGYMAL2', stopsAway: 13 });
    expect(iso(p?.departure?.at)).toBe('2026-11-30T23:58:15Z');
    expect(iso(p?.departure?.scheduledAt)).toBe('2026-11-30T23:58:18Z');
    expect(p?.departure?.live).toBe(true);
  });

  it('a skipped stop on the way is not counted', () => {
    // Seqs 17–31 are 15 stops; 30 is skipped.
    expect(stopProgress(TT, leg('2314261', 'TEGEDUN1', 31), TU, NOW, true)).toMatchObject({
      stopsAway: 14,
      nextStopId: 'ARGYMAL2',
    });
  });

  it('the bus at (or next reaching) the boarding stop is 1 stop away', () => {
    const p = stopProgress(TT, leg('2314261', 'ARGYMAL2', 17), TU, NOW, true);
    expect(p).toMatchObject({ boarding: 'upcoming', stopsAway: 1, nextStopId: 'ARGYMAL2' });
    // Timed wait on a tracked trip: LTC's departure stands.
    expect(iso(p?.departure?.at)).toBe('2026-11-30T23:49:59Z');
  });

  it('stops LTC still lists but timed before the feed are behind the bus', () => {
    const p = stopProgress(TT, leg('2314260', 'QUEERIC1', 44), TU, NOW, true);
    // 41 timed 23:46:44 (past), 42 skipped: next is 43, then 44.
    expect(p).toMatchObject({ boarding: 'upcoming', nextStopId: 'QUEECLAR', stopsAway: 2 });
    expect(iso(p?.departure?.at)).toBe('2026-11-30T23:49:23Z');
  });

  it('the bus already past the boarding stop: passed, no time, no count', () => {
    const none = { departure: null, nextStopId: null, stopsAway: null, stops: null };
    // Not listed any more, below the first listed stop.
    expect(stopProgress(TT, leg('2314261', 'DUNDEAS2', 15), TU, NOW, true)).toEqual({
      boarding: 'passed',
      ...none,
    });
    // Still listed, timed before the feed (stale early stops, and the stop just left).
    for (const [stop, seq] of [
      ['BONAMORE', 3],
      ['DUNDWAT2', 41],
    ] as const) {
      expect(stopProgress(TT, leg('2314260', stop, seq), TU, NOW, true)).toEqual({
        boarding: 'passed',
        ...none,
      });
    }
  });

  it('the boarding stop skipped: skipped', () => {
    expect(stopProgress(TT, leg('2314261', 'FLOREGE2', 30), TU, NOW, true)).toMatchObject({
      boarding: 'skipped',
      departure: null,
      stopsAway: null,
    });
  });

  it('an early bus is shown early, not held to the timetable', () => {
    // 2314260 seq 59 NATSCI: timetable 00:02:00Z; LTC predicts 00:00:21Z (layover.test.ts).
    const p = stopProgress(TT, leg('2314260', 'NATSCI', 59), TU, NOW, true);
    expect(iso(p?.departure?.at)).toBe('2026-12-01T00:00:21Z');
    expect(iso(p?.departure?.scheduledAt)).toBe('2026-12-01T00:02:00Z');
  });

  it('a timed wait where LTC copies the arrival: the bus does not leave before the timetable', () => {
    // 2314264 seq 17 ARGYMAL2: timetable arrive 01:07Z, depart 01:17Z; LTC sends departure 01:07Z
    // with scheduled_time 01:07Z (layover.test.ts). It has no bus named, so it is marked named
    // here, as live-vehicle.test.ts does, to reach the live path.
    const named: TripUpdatesFeed = {
      ...TU,
      trips: TU.trips.map((t) => (t.tripId === '2314264' ? { ...t, hasVehicle: true } : t)),
    };
    const p = stopProgress(TT, leg('2314264', 'ARGYMAL2', 17), named, NOW, false);
    expect(iso(p?.departure?.at)).toBe('2026-12-01T01:17:00Z');
    expect(p?.departure?.live).toBe(true);
  });
});

describe('stopProgress without the bus on our trip', () => {
  it('bus finishing its previous trip: the live departure, no stop count', () => {
    const p = stopProgress(TT, leg('2314155', 'NATSCI', 1), TU, NOW, false);
    expect(p).toMatchObject({ boarding: 'upcoming', nextStopId: null, stopsAway: null });
    expect(iso(p?.departure?.at)).toBe('2026-12-01T00:42:00Z');
    expect(p?.departure?.live).toBe(true);
  });

  it('the same trip and stop with busOnTrip false gives no count', () => {
    expect(stopProgress(TT, leg('2314261', 'FLORKEL2', 29), TU, NOW, false)).toMatchObject({
      stopsAway: null,
      nextStopId: null,
      departure: { live: true },
    });
  });

  it('no bus named: the timetable, labelled as such, and no count even if asked', () => {
    const p = stopProgress(TT, leg('2314157', 'NATSCI', 1), TU, NOW, true);
    expect(p).toMatchObject({ boarding: 'upcoming', stopsAway: null });
    expect(iso(p?.departure?.at)).toBe('2026-12-01T01:44:00Z');
    expect(p?.departure?.live).toBe(false);
  });

  it('stale or missing Trip Updates: the timetable', () => {
    const late = at('2026-11-30T23:49:15Z'); // header + 121 s
    for (const tu of [TU, null]) {
      const p = stopProgress(TT, leg('2314261', 'FLORKEL2', 29), tu, late, true);
      expect(p).toMatchObject({ boarding: 'upcoming', stopsAway: null, nextStopId: null });
      expect(iso(p?.departure?.at)).toBe('2026-11-30T23:58:18Z');
      expect(p?.departure?.live).toBe(false);
    }
    // At exactly 120 s it is still live.
    expect(
      stopProgress(TT, leg('2314261', 'FLORKEL2', 29), TU, at('2026-11-30T23:49:14Z'), true)
        ?.departure?.live,
    ).toBe(true);
  });

  it('a cancelled trip: cancelled', () => {
    const tt = timetableOn(
      indexFeed(parseStaticZip(read('2026-12-02-cancel/static.zip'))),
      date('2026-12-02'),
    );
    const tu: TripUpdatesFeed = decodeTripUpdates(
      read('2026-12-02-cancel/rt/2026-12-02T21-09-09Z/tripUpdates.pb'),
    );
    expect(
      stopProgress(
        tt,
        leg('2317824', 'WELLBRA1', 2, '2026-12-02'),
        tu,
        at('2026-12-02T21:09:20Z'),
        true,
      ),
    ).toEqual({
      boarding: 'canceled',
      departure: null,
      nextStopId: null,
      stopsAway: null,
      stops: null,
    });
  });

  it('null for a trip the timetable does not run on that date', () => {
    expect(
      stopProgress(TT, leg('2314261', 'FLORKEL2', 29, '2026-12-01'), TU, NOW, true),
    ).toBeNull();
  });
});

// Design 08's stop list. 2314261's stop_times.txt (Toronto times, +5 h for UTC): 16 CLARWHI2
// 18:40:55, 17 ARGYMAL2 18:42:00/18:48:00, 18 DUNDCLK4 18:49:01 … 28 FLORELE2 18:57:38, 29
// FLORKEL2 18:58:18, 30 FLOREGE2, 31 TEGEDUN1 18:59:37, 59 NATSCI 19:27:00 (arrive). Trip Updates
// at 23:47:14Z list it from seq 17: 18 DUNDCLK4 dep 23:51:48Z, 28 FLORELE2 23:57:51Z, 59 NATSCI
// arr 00:25:21Z; 2314260 seq 43 QUEECLAR dep 23:48:16Z, 59 NATSCI arr 00:00:21Z.
describe('stopProgress stop list', () => {
  const brief = (p: ReturnType<typeof stopProgress>) =>
    p?.stops?.map((x) => [
      x.stopSequence,
      x.stopId,
      x.state,
      iso(x.at ?? undefined),
      x.live,
      x.role,
    ]);

  it('the stop just passed, every stop from the next one to the boarding stop, then getting off', () => {
    const rows = brief(stopProgress(TT, leg('2314261', 'FLORKEL2', 29), TU, NOW, true));
    expect(rows).toHaveLength(15); // 16 passed, 17–29 (13), 59
    expect(rows?.slice(0, 3)).toEqual([
      [16, 'CLARWHI2', 'passed', undefined, false, null],
      [17, 'ARGYMAL2', 'next', '2026-11-30T23:49:59Z', true, null],
      [18, 'DUNDCLK4', 'upcoming', '2026-11-30T23:51:48Z', true, null],
    ]);
    expect(rows?.slice(-3)).toEqual([
      [28, 'FLORELE2', 'upcoming', '2026-11-30T23:57:51Z', true, null],
      [29, 'FLORKEL2', 'upcoming', '2026-11-30T23:58:15Z', true, 'boarding'],
      // Its arrival; the stops between boarding and alighting are not listed (as in 08).
      [59, 'NATSCI', 'upcoming', '2026-12-01T00:25:21Z', true, 'alighting'],
    ]);
  });

  it('skipped stops stay in the list, marked, with no time; stopsAway agrees with the list', () => {
    const p = stopProgress(TT, leg('2314261', 'TEGEDUN1', 31), TU, NOW, true);
    expect(brief(p)?.slice(-3)).toEqual([
      [30, 'FLOREGE2', 'skipped', undefined, false, null],
      [31, 'TEGEDUN1', 'upcoming', '2026-11-30T23:59:21Z', true, 'boarding'],
      [59, 'NATSCI', 'upcoming', '2026-12-01T00:25:21Z', true, 'alighting'],
    ]);
    const counted = p?.stops?.filter((x) => x.state === 'next' || x.state === 'upcoming');
    expect(counted?.filter((x) => x.role !== 'alighting')).toHaveLength(p?.stopsAway ?? -1);
  });

  it('a skipped stop between the last passed and the next is kept; stale early stops are not', () => {
    // 2314260: seqs 1–5 still listed but past, 41 past, 42 skipped, 43 next, 44 boarding.
    expect(brief(stopProgress(TT, leg('2314260', 'QUEERIC1', 44), TU, NOW, true))).toEqual([
      [41, 'DUNDWAT2', 'passed', undefined, false, null],
      [42, 'DUNDWEL2', 'skipped', undefined, false, null],
      [43, 'QUEECLAR', 'next', '2026-11-30T23:48:16Z', true, null],
      [44, 'QUEERIC1', 'upcoming', '2026-11-30T23:49:23Z', true, 'boarding'],
      [59, 'NATSCI', 'upcoming', '2026-12-01T00:00:21Z', true, 'alighting'],
    ]);
  });

  it('the boarding stop next: it is the next stop, after the one passed', () => {
    expect(brief(stopProgress(TT, leg('2314261', 'ARGYMAL2', 17), TU, NOW, true))).toEqual([
      [16, 'CLARWHI2', 'passed', undefined, false, null],
      [17, 'ARGYMAL2', 'next', '2026-11-30T23:49:59Z', true, 'boarding'],
      [59, 'NATSCI', 'upcoming', '2026-12-01T00:25:21Z', true, 'alighting'],
    ]);
  });

  it('without the bus on our trip: only the boarding and alighting stops', () => {
    expect(brief(stopProgress(TT, leg('2314261', 'FLORKEL2', 29), TU, NOW, false))).toEqual([
      [29, 'FLORKEL2', 'upcoming', '2026-11-30T23:58:15Z', true, 'boarding'],
      [59, 'NATSCI', 'upcoming', '2026-12-01T00:25:21Z', true, 'alighting'],
    ]);
  });

  it('no live data: timetable times, the alighting one its arrival, never marked live', () => {
    // 2314157: no bus named; NATSCI seq 1 departs 20:44:00, BONADUND seq 48 arrives 21:32:00.
    expect(
      brief(stopProgress(TT, { ...leg('2314157', 'NATSCI', 1), toSeq: 48 }, TU, NOW, true)),
    ).toEqual([
      [1, 'NATSCI', 'upcoming', '2026-12-01T01:44:00Z', false, 'boarding'],
      [48, 'BONADUND', 'upcoming', '2026-12-01T02:32:00Z', false, 'alighting'],
    ]);
    // 2314261 ARGYMAL2 as the alighting stop: timetable arrival 18:42, not the 18:48 departure.
    const stale = at('2026-11-30T23:49:15Z');
    expect(
      brief(
        stopProgress(TT, { ...leg('2314261', 'BONADUND', 1), toSeq: 17 }, null, stale, true),
      )?.at(-1),
    ).toEqual([17, 'ARGYMAL2', 'upcoming', '2026-11-30T23:42:00Z', false, 'alighting']);
  });
});
