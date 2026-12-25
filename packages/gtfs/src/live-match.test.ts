import { readFileSync } from 'node:fs';
import { serviceTimeToInstant } from '@busward/shared';
import { describe, expect, it } from 'vitest';
import { departuresAt, type Departure } from './departures.ts';
import { indexLive } from './live.ts';
import { forecast, type WatchOption } from './monitor.ts';
import { decodeTripUpdates, type TripUpdatesFeed } from './rt.ts';
import { parseStaticZip } from './static.ts';
import { canBoard, indexFeed, timetableOn, type StopVisit } from './timetable.ts';

// The monitor (forecast) and GET /departures read live data through one matcher (indexLive).
// Fixture ltc/2026-11-30 (routes 02, 13): live trip IDs match its static zip. Expected values
// were read from stop_times.txt and the decoded feed with a throwaway script, not from this code.
// Toronto wall time (UTC−5). First snapshot, 18:47:38:
//   2314261 (02) seq 17 ARGYMAL2: timetable depart 18:48:00; live departure 18:49:59.
//   2314261 seq 18 DUNDCLK4: timetable 18:49:01; live 18:51:48.

const SET = '../../../data/fixtures/ltc/2026-11-30';
const decode = () =>
  decodeTripUpdates(
    new Uint8Array(
      readFileSync(new URL(`${SET}/rt/2026-11-30T23-47-38Z/tripUpdates.pb`, import.meta.url)),
    ),
  );
const feed = decode();
const index = indexFeed(
  parseStaticZip(new Uint8Array(readFileSync(new URL(`${SET}/static.zip`, import.meta.url)))),
);
const DAY = Temporal.PlainDate.from('2026-11-30');
const timetable = timetableOn(index, DAY);
const at = (hms: string) =>
  Temporal.ZonedDateTime.from(`2026-11-30T${hms}[America/Toronto]`).toInstant();
const clock = (i: Temporal.Instant) =>
  i.toZonedDateTimeISO('America/Toronto').toPlainTime().toString();

/** A one-leg option boarding at `visit` and riding one stop, as the planner would build it. */
function optionFrom(visit: StopVisit): WatchOption {
  const next = visit.trip.stopTimes[visit.index + 1];
  if (next === undefined) throw new Error('optionFrom: the last stop has no next stop');
  return {
    legs: [
      {
        tripId: visit.trip.trip.tripId,
        routeId: visit.trip.trip.routeId,
        serviceDate: visit.trip.serviceDate,
        fromStopId: visit.stopTime.stopId,
        toStopId: next.stopId,
        fromSeq: visit.stopTime.stopSequence,
        toSeq: next.stopSequence,
        departAt: serviceTimeToInstant(DAY, visit.departSecs),
        arriveAt: serviceTimeToInstant(DAY, next.arrivalSecs + visit.trip.offsetSecs),
      },
    ],
    from: { stopId: visit.stopTime.stopId, walkMin: 4 },
    to: { stopId: next.stopId, walkMin: 0 },
  };
}

const visitOf = (tripId: string, stopId: string): StopVisit => {
  const v = timetable.visits.get(stopId)?.find((x) => x.trip.trip.tripId === tripId);
  if (v === undefined) throw new Error(`no visit ${tripId} at ${stopId}`);
  return v;
};

/** What each consumer shows for trip 2314261 boarding at ARGYMAL2, given `f`. */
function both(f: TripUpdatesFeed) {
  const d = departuresAt(timetable, 'ARGYMAL2', at('18:40:00'), f, { windowMinutes: 30 }).find(
    (x) => x.tripId === '2314261',
  );
  const m = forecast(optionFrom(visitOf('2314261', 'ARGYMAL2')), indexLive(f));
  return {
    departures: d && { at: clock(d.expectedAt), source: d.timeSource },
    monitor: { at: clock(m.departAt), live: m.live, broken: m.broken },
  };
}

describe('one live matcher for the monitor and departures (real 2026-11-30 snapshot)', () => {
  it('both read the real prediction for 2314261 at ARGYMAL2', () => {
    expect(both(feed)).toEqual({
      departures: { at: '18:49:59', source: 'live' },
      monitor: { at: '18:49:59', live: true, broken: null },
    });
  });

  it('a live update at the right sequence for another stop_id is no live data for this stop', () => {
    // LTC's live stop list can differ from the zip's (trip 2320649 listed a sixth stop,
    // EXEWONDE, that the static trip does not have). Rename seq 17's stop the same way: the
    // 18:49:59 must not be lent to ARGYMAL2, and the stop is not "passed" either.
    const f = decode();
    const t = f.trips.find((x) => x.tripId === '2314261');
    const s = t?.stops.find((x) => x.stopSequence === 17);
    if (s === undefined) throw new Error('fixture changed: 2314261 seq 17 missing');
    s.stopId = 'EXEWONDE';
    expect(indexLive(f).at('2314261', DAY, 17, 'ARGYMAL2')).toEqual({ kind: 'none' });
    expect(both(f)).toEqual({
      departures: { at: '18:48:00', source: 'scheduled' },
      monitor: { at: '18:48:00', live: false, broken: null },
    });
  });

  it('an ADDED trip sent twice (ADDED + DUPLICATED) is read once and lends its time', () => {
    // On the matched full feed the ADDED trip 2316438 (route 10) is a timetabled trip: same
    // trip_id, stops and sequences as the zip, scheduled_time equal to the static time, sent
    // twice with identical stops. Relabel 2314261 the same way.
    const f = decode();
    const i = f.trips.findIndex((x) => x.tripId === '2314261');
    const t = f.trips[i];
    if (t === undefined) throw new Error('fixture changed: 2314261 missing');
    f.trips[i] = { ...t, relationship: 'ADDED' };
    f.trips.splice(i + 1, 0, { ...t, relationship: 'DUPLICATED' });
    expect(both(f)).toEqual(both(feed));
    const listed = departuresAt(timetable, 'ARGYMAL2', at('18:40:00'), f, { windowMinutes: 30 });
    expect(listed.filter((x) => x.tripId === '2314261')).toHaveLength(1);
  });

  it('agree on every boardable visit of the day: time, source, passed, cancelled, skipped', () => {
    const live = indexLive(feed);
    const counts = { live: 0, scheduled: 0, passed: 0 };
    for (const [stopId, visits] of timetable.visits) {
      const shown = new Map<string, Departure>(
        departuresAt(timetable, stopId, at('00:00:00'), feed, {
          windowMinutes: 30 * 60,
          limit: Infinity,
        }).map((d) => [`${d.tripId}|${d.serviceDate.toString()}|${String(d.stopSequence)}`, d]),
      );
      for (const v of visits) {
        if (!canBoard(v.stopTime) || v.index === v.trip.stopTimes.length - 1) continue;
        if (!v.trip.serviceDate.equals(DAY)) continue; // yesterday's trips are before 00:00
        const d = shown.get(
          `${v.trip.trip.tripId}|${DAY.toString()}|${String(v.stopTime.stopSequence)}`,
        );
        const m = forecast(optionFrom(v), live);
        const where = `${v.trip.trip.tripId} seq ${String(v.stopTime.stopSequence)} ${stopId}`;
        if (d === undefined) {
          expect(m.broken?.reason, where).toBe('passed');
          counts.passed++;
          continue;
        }
        expect(m.departAt.toString(), where).toBe(d.expectedAt.toString());
        expect(m.live, where).toBe(d.timeSource === 'live');
        if (d.status === 'cancelled') expect(m.broken?.reason, where).toBe('canceled');
        if (d.status === 'skipped') expect(m.broken?.reason, where).toBe('skipped');
        counts[d.timeSource]++;
      }
    }
    // Not vacuous: the snapshot has live, passed and timetable-only visits.
    expect(counts.live).toBeGreaterThan(100);
    expect(counts.passed).toBeGreaterThan(100);
    expect(counts.scheduled).toBeGreaterThan(100);
  });
});
