import { readFileSync } from 'node:fs';
import { serviceDayOrigin } from '@busward/shared';
import { describe, expect, it } from 'vitest';
import { departuresAt, type Departure } from './departures.ts';
import type { RtStopUpdate, RtTripUpdate, TripUpdatesFeed } from './rt.ts';
import { parseStaticZip } from './static.ts';
import { indexFeed, timetableOn } from './timetable.ts';

// Real LTC schedule in force 2026-11-29 to 2027-02-06, routes 02 and 13.
const index = indexFeed(
  parseStaticZip(
    new Uint8Array(
      readFileSync(new URL('../../../data/fixtures/ltc/2026-11-24/static.zip', import.meta.url)),
    ),
  ),
);
const date = (s: string) => Temporal.PlainDate.from(s);
const at = (s: string) => Temporal.ZonedDateTime.from(`${s}[America/Toronto]`).toInstant();
const ids = (ds: Departure[]) => ds.map((d) => d.tripId);

// Monday 2026-11-30 at WESTSAR2 (route 02, stop_sequence 4 on every trip), from stop_times.txt:
//   2314167, 8:03:00 · 2314132, 8:18:00 · 2314168, 8:33:00 · 2314133, 8:48:00
//   2314169, 9:03:00 · 2314134, 9:18:00 · 2314170, 9:33:00
const MONDAY = timetableOn(index, date('2026-11-30'));
const STOP = 'WESTSAR2';
const NOW = at('2026-11-30T08:00:00');

// Live data below is built as decoded TripUpdatesFeed objects whose shape mirrors the real LTC
// feed (fixture ltc/2026-11-24, e.g. trip 2385757): relationship SCHEDULED, direction_id
// absent, every stop update carrying arrival and departure with absolute time and
// scheduled_time, and passed stops already dropped. Trip IDs and times come from the static.
function stopUpdate(
  stopSequence: number,
  stopId: string,
  scheduled: Temporal.Instant,
  delaySecs: number,
  skipped = false,
): RtStopUpdate {
  const event = { time: scheduled.add({ seconds: delaySecs }), scheduled };
  return {
    stopSequence,
    stopId,
    skipped,
    arrival: skipped ? null : event,
    departure: skipped ? null : event,
  };
}

/** A live update for a real trip from `fromSequence` on, every stop `delaySecs` late. */
function liveTrip(
  tripId: string,
  serviceDate: string,
  delaySecs: number,
  opts: {
    fromSequence?: number;
    relationship?: RtTripUpdate['relationship'];
    skip?: number[];
  } = {},
): RtTripUpdate {
  const sd = date(serviceDate);
  const trip = timetableOn(index, sd).trips.find(
    (t) => t.trip.tripId === tripId && t.serviceDate.equals(sd),
  );
  if (trip === undefined) throw new Error(`no trip ${tripId} on ${serviceDate}`);
  const origin = serviceDayOrigin(sd);
  return {
    tripId,
    routeId: trip.trip.routeId,
    directionId: null,
    startDate: sd,
    relationship: opts.relationship ?? 'SCHEDULED',
    hasVehicle: true,
    stops: trip.stopTimes
      .filter((st) => st.stopSequence >= (opts.fromSequence ?? 1))
      .map((st) =>
        stopUpdate(
          st.stopSequence,
          st.stopId,
          origin.add({ seconds: st.departureSecs }),
          delaySecs,
          opts.skip?.includes(st.stopSequence) ?? false,
        ),
      ),
  };
}

const feed = (...trips: RtTripUpdate[]): TripUpdatesFeed => ({
  timestamp: NOW.subtract({ seconds: 20 }),
  trips,
  rejected: 0,
});

describe('departuresAt (real LTC schedule)', () => {
  it('without live data lists timetabled departures from now, labelled scheduled', () => {
    const ds = departuresAt(MONDAY, STOP, NOW, null);
    expect(ids(ds).slice(0, 4)).toEqual(['2314167', '2314132', '2314168', '2314133']);
    expect(ds[0]).toMatchObject({
      routeId: '02',
      routeShortName: '02',
      headsign: '2A Argyle Mall via Hale & Trafalgar',
      stopSequence: 4,
      timeSource: 'scheduled',
      status: 'scheduled',
      delayMinutes: null,
    });
    expect(ds[0]?.scheduledAt.toString()).toBe('2026-11-30T13:03:00Z');
    expect(ds[0]?.expectedAt).toEqual(ds[0]?.scheduledAt);
    expect(ds.every((d) => d.timeSource === 'scheduled')).toBe(true);
  });

  it('keeps to the window (90 min) and the limit', () => {
    const ds = departuresAt(MONDAY, STOP, NOW, null);
    // 8:03 … 9:18 are within 90 minutes; 9:33 is not.
    expect(ids(ds)).toContain('2314134');
    expect(ids(ds)).not.toContain('2314170');
    expect(
      ds.every((d) => Temporal.Instant.compare(d.expectedAt, NOW.add({ minutes: 90 })) <= 0),
    ).toBe(true);
    expect(departuresAt(MONDAY, STOP, NOW, null, { limit: 2 })).toHaveLength(2);
    expect(
      departuresAt(MONDAY, STOP, NOW, null, { windowMinutes: 20 }).map((d) => d.tripId),
    ).toEqual(['2314167', '2314132']);
  });

  it('leaves out departures already gone by the timetable', () => {
    const ds = departuresAt(MONDAY, STOP, at('2026-11-30T08:03:01'), null);
    expect(ids(ds)[0]).toBe('2314132');
    // Exactly at the time still counts.
    expect(ids(departuresAt(MONDAY, STOP, at('2026-11-30T08:03:00'), null))[0]).toBe('2314167');
  });

  it('uses a live prediction: late', () => {
    const ds = departuresAt(MONDAY, STOP, NOW, feed(liveTrip('2314167', '2026-11-30', 20 * 60)));
    const d = ds.find((x) => x.tripId === '2314167');
    expect(d).toMatchObject({ timeSource: 'live', status: 'late', delayMinutes: 20 });
    expect(d?.expectedAt.toString()).toBe('2026-11-30T13:23:00Z');
    expect(d?.scheduledAt.toString()).toBe('2026-11-30T13:03:00Z');
    // Sorted by the time shown: the 8:18 now leaves before the late 8:03.
    expect(ids(ds).slice(0, 2)).toEqual(['2314132', '2314167']);
  });

  it('uses a live prediction: early, and small deviations count as on time', () => {
    const early = departuresAt(MONDAY, STOP, NOW, feed(liveTrip('2314132', '2026-11-30', -4 * 60)));
    expect(early.find((x) => x.tripId === '2314132')).toMatchObject({
      status: 'early',
      delayMinutes: -4,
      timeSource: 'live',
    });
    const onTime = departuresAt(MONDAY, STOP, NOW, feed(liveTrip('2314132', '2026-11-30', 100)));
    expect(onTime.find((x) => x.tripId === '2314132')).toMatchObject({
      status: 'on_time',
      delayMinutes: 2,
    });
    const late3 = departuresAt(MONDAY, STOP, NOW, feed(liveTrip('2314132', '2026-11-30', 180)));
    expect(late3.find((x) => x.tripId === '2314132')?.status).toBe('late');
    const early1 = departuresAt(MONDAY, STOP, NOW, feed(liveTrip('2314132', '2026-11-30', -60)));
    expect(early1.find((x) => x.tripId === '2314132')?.status).toBe('early');
  });

  it('shows a late bus whose timetabled time has passed, and drops an early one already gone', () => {
    const now = at('2026-11-30T08:05:00');
    const late = departuresAt(MONDAY, STOP, now, feed(liveTrip('2314167', '2026-11-30', 6 * 60)));
    expect(ids(late)[0]).toBe('2314167');
    const gone = departuresAt(MONDAY, STOP, NOW, feed(liveTrip('2314167', '2026-11-30', -4 * 60)));
    expect(ids(gone)).not.toContain('2314167'); // predicted 7:59, before now
  });

  it('matches live data on start_date: the same trip_id on another service day does not count', () => {
    const ds = departuresAt(MONDAY, STOP, NOW, feed(liveTrip('2314167', '2026-12-01', 8 * 60)));
    expect(ds.find((x) => x.tripId === '2314167')).toMatchObject({
      timeSource: 'scheduled',
      status: 'scheduled',
    });
  });

  it('matches live data on stop_sequence: an update for another stop does not count', () => {
    // The trip is in the feed from stop 4 on, but stop 4's own update is missing; stop 5 is late.
    const t = liveTrip('2314167', '2026-11-30', 8 * 60, { fromSequence: 3 });
    t.stops = t.stops.filter((s) => s.stopSequence !== 4);
    const d = departuresAt(MONDAY, STOP, NOW, feed(t)).find((x) => x.tripId === '2314167');
    expect(d).toMatchObject({ timeSource: 'scheduled', status: 'scheduled' });
  });

  it('omits a bus that has passed the stop (LTC dropped the stop from the trip)', () => {
    // Updates start at sequence 5, so stop 4 (WESTSAR2) has been passed.
    const passed = liveTrip('2314167', '2026-11-30', 0, { fromSequence: 5 });
    expect(ids(departuresAt(MONDAY, STOP, NOW, feed(passed)))).not.toContain('2314167');
    // Updates starting at the stop itself: not passed.
    const atStop = liveTrip('2314167', '2026-11-30', 0, { fromSequence: 4 });
    expect(ids(departuresAt(MONDAY, STOP, NOW, feed(atStop)))).toContain('2314167');
  });

  it('an update at the same sequence for a different stop_id is neither a match nor "passed"', () => {
    // LTC's live stop IDs do not always exist in the static zip (DECISIONS.md 2026-11-21).
    const t = liveTrip('2314167', '2026-11-30', 8 * 60, { fromSequence: 4 });
    t.stops = t.stops.map((s) => (s.stopSequence === 4 ? { ...s, stopId: 'OTHERSTOP' } : s));
    const d = departuresAt(MONDAY, STOP, NOW, feed(t)).find((x) => x.tripId === '2314167');
    expect(d).toMatchObject({ timeSource: 'scheduled', status: 'scheduled' });
  });

  it('a cancelled trip stays listed as cancelled, at its timetabled time', () => {
    const t = liveTrip('2314132', '2026-11-30', 0, {
      relationship: 'CANCELED',
      skip: Array.from({ length: 80 }, (_, i) => i + 1),
    });
    const d = departuresAt(MONDAY, STOP, NOW, feed(t)).find((x) => x.tripId === '2314132');
    expect(d).toMatchObject({ status: 'cancelled', timeSource: 'scheduled', delayMinutes: null });
    expect(d?.expectedAt.toString()).toBe('2026-11-30T13:18:00Z');
  });

  it('a skipped stop stays listed as skipped; other stops of the trip are unaffected', () => {
    const t = liveTrip('2314132', '2026-11-30', 5 * 60, { skip: [4] });
    const d = departuresAt(MONDAY, STOP, NOW, feed(t)).find((x) => x.tripId === '2314132');
    expect(d).toMatchObject({ status: 'skipped', timeSource: 'scheduled' });
    const next = departuresAt(MONDAY, 'WESTSAR4', NOW, feed(t)).find((x) => x.tripId === '2314132');
    expect(next).toMatchObject({ status: 'late', timeSource: 'live', delayMinutes: 5 });
  });

  it('reads ADDED and DUPLICATED entities for timetabled trips (DECISIONS.md 2026-11-30)', () => {
    // On the matched 2026-11-30 feed, ADDED trip 2316438 is a timetabled trip in the zip.
    for (const relationship of ['ADDED', 'DUPLICATED'] as const) {
      const t = liveTrip('2314167', '2026-11-30', 8 * 60, { relationship });
      const d = departuresAt(MONDAY, STOP, NOW, feed(t)).find((x) => x.tripId === '2314167');
      expect(d).toMatchObject({ timeSource: 'live', status: 'late', delayMinutes: 8 });
    }
  });

  it("includes the previous service day's after-midnight trips, matched on that service date", () => {
    // Monday's 2314198 leaves WESTSAR2 at 24:21:00, i.e. Tuesday 00:21.
    const tuesday = timetableOn(index, date('2026-12-01'));
    const now = at('2026-12-01T00:10:00');
    const plain = departuresAt(tuesday, STOP, now, null);
    expect(plain[0]).toMatchObject({ tripId: '2314198' });
    expect(plain[0]?.serviceDate.toString()).toBe('2026-11-30');
    expect(plain[0]?.scheduledAt.toString()).toBe('2026-12-01T05:21:00Z');

    const live = departuresAt(tuesday, STOP, now, feed(liveTrip('2314198', '2026-11-30', 4 * 60)));
    expect(live[0]).toMatchObject({ tripId: '2314198', timeSource: 'live', delayMinutes: 4 });
    // The same trip_id dated Tuesday is a different run (Tuesday night's), not this one.
    const wrongDay = departuresAt(
      tuesday,
      STOP,
      now,
      feed(liveTrip('2314198', '2026-12-01', 4 * 60)),
    );
    expect(wrongDay[0]).toMatchObject({ tripId: '2314198', timeSource: 'scheduled' });
  });

  it("leaves out a trip's last stop", () => {
    // Weekday 2314227 ends at HALEBRY1 (sequence 13) at 19:34; 2314228 passes it at 20:02:53.
    const ds = departuresAt(MONDAY, 'HALEBRY1', at('2026-11-30T19:30:00'), null, {
      windowMinutes: 40,
    });
    expect(ids(ds)).not.toContain('2314227');
    expect(ids(ds)).toContain('2314228');
  });

  it('leaves out visits where boarding is not allowed (pickup_type 1)', () => {
    // Saturday 2317915 (route 13) starts at WELLBRA2 at 8:15 with pickup_type 1.
    const saturday = timetableOn(index, date('2026-12-05'));
    const visits = saturday.visits.get('WELLBRA2') ?? [];
    expect(visits.some((v) => v.trip.trip.tripId === '2317915')).toBe(true);
    const ds = departuresAt(saturday, 'WELLBRA2', at('2026-12-05T08:10:00'), null, {
      windowMinutes: 10,
    });
    expect(ids(ds)).not.toContain('2317915');
  });

  it('an unknown stop has no departures', () => {
    expect(departuresAt(MONDAY, 'NOSUCHSTOP', NOW, null)).toEqual([]);
  });
});
