import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { departuresAt } from './departures.ts';
import { indexLive, type LiveStop } from './live.ts';
import { forecast } from './monitor.ts';
import { decodeTripUpdates, type TripUpdatesFeed } from './rt.ts';
import { parseStaticZip } from './static.ts';
import { indexFeed, timetableOn } from './timetable.ts';

// LTC sometimes keeps stale, past-timed updates for a trip's first stops after the bus has moved
// on, so "missing and below the lowest listed stop" misses stops the bus has passed. Fixture
// ltc/2026-12-01-late (route 02, Tuesday service day 2026-12-01). Expected values were read from
// stop_times.txt and the snapshots decoded with gtfs-realtime-bindings in a throwaway script, not
// from this code. Times UTC (Toronto = UTC−5).
//
// Trip 2314270 (toward NATSCI, 59 stops; DUNDADE2 is seq 37, timetabled 23:54:00 = 04:54:00Z):
//   header 04:55:37  listed 1–8 (all timed 04:30–04:36, before the header), 36 (past), 37–59;
//                    seq 37 timed 04:56:02, ahead of the header.
//   header 04:57:07  listed 1–8 (same stale times), 38 (past), 39–59 (42 past, the rest ahead).
//                    Seqs 9–37 are not listed: the bus has passed them.
//   header 04:57:37  listed 1–8, 40–59 (42 past); seq 40 is the lowest stop timed ahead.
// Seq 42 (DUNDWEL2) is SKIPPED in all three, with times; a skipped stop is never taken as
// evidence that the bus has gone by.
// In no capture (11-24/25, 11-30, 12-01 late; 25,000+ trip updates) did a stop this rule calls
// passed come back in a later snapshot.

const SET = '../../../data/fixtures/ltc/2026-12-01-late';
const decode = (stamp: string) =>
  decodeTripUpdates(
    new Uint8Array(readFileSync(new URL(`${SET}/rt/${stamp}/tripUpdates.pb`, import.meta.url))),
  );
const TUE = Temporal.PlainDate.from('2026-12-01');
const TRIP = '2314270';
const staticFeed = parseStaticZip(
  new Uint8Array(readFileSync(new URL(`${SET}/static.zip`, import.meta.url))),
);
/** stop_id at each stop_sequence of 2314270, from stop_times.txt. */
const stopAt = new Map(
  staticFeed.stopTimes.filter((s) => s.tripId === TRIP).map((s) => [s.stopSequence, s.stopId]),
);

const at = (f: TripUpdatesFeed, seq: number): LiveStop['kind'] =>
  indexLive(f).at(TRIP, TUE, seq, stopAt.get(seq) ?? '?').kind;

/** "1-8 predicted, 9-37 passed, …": the verdict for every static stop of 2314270, as runs. */
function verdicts(f: TripUpdatesFeed): string {
  const runs: string[] = [];
  let start = 1;
  let kind = at(f, 1);
  for (let seq = 2; seq <= stopAt.size + 1; seq++) {
    const k = seq <= stopAt.size ? at(f, seq) : null;
    if (k === kind) continue;
    runs.push(`${String(start)}-${String(seq - 1)} ${kind}`);
    start = seq;
    if (k !== null) kind = k;
  }
  return runs.join(', ');
}

/** The stop update at `seq` of 2314270 in `f` (to edit a real update minimally). */
function stopUpdate(f: TripUpdatesFeed, seq: number) {
  const s = f.trips.find((t) => t.tripId === TRIP)?.stops.find((x) => x.stopSequence === seq);
  if (s === undefined) throw new Error(`fixture changed: ${TRIP} seq ${String(seq)} missing`);
  return s;
}

describe('a missing stop above stale, past-timed updates (real 2026-12-01 late capture)', () => {
  it('the snapshots are the ones described above', () => {
    expect(decode('2026-12-02T04-55-41Z').timestamp.toString()).toBe('2026-12-02T04:55:37Z');
    expect(decode('2026-12-02T04-57-13Z').timestamp.toString()).toBe('2026-12-02T04:57:07Z');
    expect(decode('2026-12-02T04-57-43Z').timestamp.toString()).toBe('2026-12-02T04:57:37Z');
    expect(stopAt.get(37)).toBe('DUNDADE2');
    expect(stopAt.size).toBe(59);
  });

  it('DUNDADE2 (seq 37) is predicted while listed ahead, and passed once dropped', () => {
    expect(at(decode('2026-12-02T04-55-41Z'), 37)).toBe('predicted');
    expect(at(decode('2026-12-02T04-57-13Z'), 37)).toBe('passed');
  });

  it('every stop of 2314270: the dropped ones between the stale stops and the bus are passed', () => {
    expect(verdicts(decode('2026-12-02T04-55-41Z'))).toBe(
      '1-8 predicted, 9-35 passed, 36-41 predicted, 42-42 skipped, 43-59 predicted',
    );
    expect(verdicts(decode('2026-12-02T04-57-13Z'))).toBe(
      '1-8 predicted, 9-37 passed, 38-41 predicted, 42-42 skipped, 43-59 predicted',
    );
    // Seq 39, right below the lowest stop timed ahead (40), is passed too.
    expect(verdicts(decode('2026-12-02T04-57-43Z'))).toBe(
      '1-8 predicted, 9-39 passed, 40-41 predicted, 42-42 skipped, 43-59 predicted',
    );
  });

  it('the monitor treats the bus as gone and departures leave it out', () => {
    const f = decode('2026-12-02T04-57-13Z');
    const v = timetableOn(indexFeed(staticFeed), TUE)
      .visits.get('DUNDADE2')
      ?.find((x) => x.trip.trip.tripId === TRIP);
    if (v === undefined) throw new Error('fixture changed: no 2314270 visit at DUNDADE2');
    const m = forecast(
      {
        legs: [
          {
            tripId: TRIP,
            routeId: '02',
            serviceDate: TUE,
            fromStopId: 'DUNDADE2',
            toStopId: 'NATSCI',
            fromSeq: 37,
            toSeq: 59,
            departAt: Temporal.Instant.from('2026-12-02T04:54:00Z'),
            arriveAt: Temporal.Instant.from('2026-12-02T05:08:00Z'),
          },
        ],
        from: { stopId: 'DUNDADE2', walkMin: 4 },
        to: { stopId: 'NATSCI', walkMin: 3 },
      },
      indexLive(f),
    );
    expect(m.broken).toEqual({ reason: 'passed', leg: 0 });
    // Even with the window opened before the timetabled 23:54, the gone bus is not listed.
    const shown = departuresAt(
      timetableOn(indexFeed(staticFeed), TUE),
      'DUNDADE2',
      Temporal.Instant.from('2026-12-02T04:50:00Z'),
      f,
      { windowMinutes: 30, limit: Infinity },
    );
    expect(shown.map((d) => d.tripId)).not.toContain(TRIP);
  });

  it('one stale stop timed even 1 s after the header means the bus may not have passed: no data', () => {
    // The header, not the clock, is the reference: the feed's times are as of its header.
    const f = decode('2026-12-02T04-57-13Z');
    const s = stopUpdate(f, 8);
    const later = { time: f.timestamp.add({ seconds: 1 }), scheduled: null };
    s.arrival = later;
    s.departure = later;
    expect(verdicts(f)).toBe(
      '1-8 predicted, 9-37 none, 38-41 predicted, 42-42 skipped, 43-59 predicted',
    );
  });

  it('a stale stop timed exactly at the header is not yet before it: no data', () => {
    const f = decode('2026-12-02T04-57-13Z');
    const s = stopUpdate(f, 3);
    s.departure = { time: f.timestamp, scheduled: null };
    expect(at(f, 37)).toBe('none');
    expect(at(f, 2)).toBe('predicted');
  });

  it('a stale stop whose arrival is past but departure is ahead (a wait) is not past', () => {
    const f = decode('2026-12-02T04-57-13Z');
    const s = stopUpdate(f, 5);
    s.departure = { time: f.timestamp.add({ minutes: 2 }), scheduled: null };
    expect(at(f, 37)).toBe('none');
    expect(at(f, 4)).toBe('predicted');
  });

  it('a skipped stale stop is no evidence the bus has gone by: no data above it', () => {
    const f = decode('2026-12-02T04-57-13Z');
    stopUpdate(f, 5).skipped = true;
    expect(at(f, 37)).toBe('none');
  });

  it('a stop missing between two stops timed ahead stays no data (LTC left it out, bus not there)', () => {
    // Drop seq 45 from the 04:57:07 update: listed below it are 39–41, 43, 44 (timed ahead).
    const f = decode('2026-12-02T04-57-13Z');
    const t = f.trips.find((x) => x.tripId === TRIP);
    if (t === undefined) throw new Error('fixture changed');
    t.stops = t.stops.filter((x) => x.stopSequence !== 45);
    expect(at(f, 45)).toBe('none');
    expect(at(f, 37)).toBe('passed');
  });

  it('nothing is concluded above the highest listed stop, even when every listed stop is past', () => {
    // Keep only the stale seqs 1–8: the bus could be anywhere after them.
    const f = decode('2026-12-02T04-57-13Z');
    const t = f.trips.find((x) => x.tripId === TRIP);
    if (t === undefined) throw new Error('fixture changed');
    t.stops = t.stops.filter((x) => x.stopSequence <= 8);
    expect(verdicts(f)).toBe('1-8 predicted, 9-59 none');
  });
});
