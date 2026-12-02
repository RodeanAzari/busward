import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ObservationTracker, type Observation } from './observe.ts';
import {
  decodeTripUpdates,
  type RtStopUpdate,
  type RtTripUpdate,
  type TripUpdatesFeed,
} from './rt.ts';

// ---- Real data: 10 snapshots 30 s apart, routes 02, 04, 10, 17 (data/fixtures/README.md).
const ROOT = new URL('../../../data/fixtures/ltc/2026-11-25/rt/', import.meta.url);
const REAL: TripUpdatesFeed[] = readdirSync(ROOT)
  .sort()
  .map((s) =>
    decodeTripUpdates(new Uint8Array(readFileSync(new URL(`${s}/tripUpdates.pb`, ROOT)))),
  );

function runAll(feeds: TripUpdatesFeed[]) {
  const tracker = new ObservationTracker();
  const observations: Observation[] = [];
  let duplicates = 0;
  const discarded = { unwatched: 0, no_prediction: 0, vanished_early: 0 };
  for (const f of feeds) {
    const r = tracker.update(f);
    observations.push(...r.observations);
    duplicates += r.duplicates;
    for (const k of Object.keys(discarded) as (keyof typeof discarded)[])
      discarded[k] += r.discarded[k];
  }
  return { tracker, observations, duplicates, discarded };
}

describe('ObservationTracker on real LTC snapshots', () => {
  const { observations, duplicates, discarded } = runAll(REAL);

  it('logs a stop that dropped out with its last prediction (read from the raw feed)', () => {
    // Trip 2385833, route 02, stop 7 CARLCAPR is in the 00:33:30Z snapshot and gone at 00:34:00Z.
    // Its last departure: time 1795653213, scheduled_time 1795653150, delay 63.
    const o = observations.find((x) => x.tripId === '2385833' && x.stopSequence === 7);
    expect(o).toBeDefined();
    expect({
      ...o,
      serviceDate: o?.serviceDate.toString(),
      scheduled: o?.scheduled?.toString(),
      observed: o?.observed?.toString(),
    }).toEqual({
      serviceDate: '2026-11-25',
      tripId: '2385833',
      stopSequence: 7,
      routeId: '02',
      directionId: null,
      stopId: 'CARLCAPR',
      scheduled: '2026-11-26T00:32:30Z',
      observed: '2026-11-26T00:33:33Z',
      delaySecs: 63,
      wasCanceled: false,
      wasSkipped: false,
    });
  });

  it('logs each stop at most once', () => {
    const keys = observations.map(
      (o) => `${o.serviceDate.toString()}|${o.tripId}|${String(o.stopSequence)}`,
    );
    expect(new Set(keys).size).toBe(keys.length);
    expect(observations.length).toBeGreaterThan(50);
  });

  it('logs the stops of a trip that left the feed, with an out-of-range direction as unknown', () => {
    // 2387960 (route 10, direction_id 11 in the feed) is present at first and gone by the end.
    const trip = observations.filter((o) => o.tripId === '2387960');
    expect(trip.length).toBeGreaterThan(0);
    expect(trip.every((o) => o.directionId === null && o.routeId === '10')).toBe(true);
  });

  it('counts the second copy of each ADDED/DUPLICATED trip, once per snapshot', () => {
    // Route 04 trips 2386456 and 2386519 arrive twice in every snapshot.
    expect(duplicates).toBe(2 * REAL.length);
  });

  it('discards nothing on an unbroken 30 s sequence', () => {
    expect(discarded).toEqual({ unwatched: 0, no_prediction: 0, vanished_early: 0 });
  });

  it('a gap in the snapshots makes stops that vanished during it "unwatched", not observed', () => {
    const first = REAL[0];
    const later = REAL[5]; // 2.5 minutes later
    if (first === undefined || later === undefined) throw new Error('fixture too short');
    const r = runAll([first, later]);
    expect(r.observations).toEqual([]);
    expect(r.discarded.unwatched).toBeGreaterThan(0);
  });
});

// ---- Minimal cases, shaped like the real entities above.
const T0 = Temporal.Instant.from('2026-11-26T00:33:30Z');
const at = (s: number) => T0.add({ seconds: s });
const DATE = Temporal.PlainDate.from('2026-11-25');

function stop(
  seq: number,
  time: number | null,
  scheduled: number | null,
  skipped = false,
): RtStopUpdate {
  const ev =
    time === null ? null : { time: at(time), scheduled: scheduled === null ? null : at(scheduled) };
  return { stopSequence: seq, stopId: `S${String(seq)}`, skipped, arrival: ev, departure: ev };
}
function trip(stops: RtStopUpdate[], over: Partial<RtTripUpdate> = {}): RtTripUpdate {
  return {
    tripId: '2385833',
    routeId: '02',
    directionId: 0,
    startDate: DATE,
    relationship: 'SCHEDULED',
    hasVehicle: true,
    stops,
    ...over,
  };
}
const feed = (t: number, ...trips: RtTripUpdate[]): TripUpdatesFeed => ({
  timestamp: at(t),
  trips,
  rejected: 0,
});

describe('ObservationTracker rules', () => {
  it('a stop is final when it leaves its trip; uses the last prediction, not the first', () => {
    const tr = new ObservationTracker();
    tr.update(feed(0, trip([stop(7, 40, 30), stop(8, 100, 90)])));
    tr.update(feed(30, trip([stop(7, 55, 30), stop(8, 110, 90)])));
    const r = tr.update(feed(60, trip([stop(8, 112, 90)])));
    expect(r.observations).toHaveLength(1);
    expect(r.observations[0]).toMatchObject({ stopSequence: 7, delaySecs: 25, wasSkipped: false });
    expect(r.observations[0]?.observed?.equals(at(55))).toBe(true);
    expect(tr.size).toBe(1);
  });

  it('an early bus gives a negative delay', () => {
    const tr = new ObservationTracker();
    tr.update(feed(0, trip([stop(7, 20, 60), stop(8, 100, 90)])));
    const r = tr.update(feed(30, trip([stop(8, 100, 90)])));
    expect(r.observations[0]?.delaySecs).toBe(-40);
  });

  it('when the trip leaves the feed, all of its remaining stops are final', () => {
    const tr = new ObservationTracker();
    tr.update(feed(0, trip([stop(30, 10, 10), stop(31, 25, 20)])));
    const r = tr.update(feed(30));
    expect(r.observations.map((o) => o.stopSequence).sort()).toEqual([30, 31]);
    expect(tr.size).toBe(0);
  });

  it('a stop seen last more than 120 s before it vanished is discarded as unwatched', () => {
    const tr = new ObservationTracker();
    tr.update(feed(0, trip([stop(7, 40, 30)])));
    expect(tr.update(feed(121)).discarded.unwatched).toBe(1);
    const ok = new ObservationTracker();
    ok.update(feed(0, trip([stop(7, 40, 30)])));
    expect(ok.update(feed(120)).observations).toHaveLength(1);
  });

  it('a prediction more than 10 min ahead when it vanished is discarded (trip pulled, not run)', () => {
    const tr = new ObservationTracker();
    tr.update(feed(0, trip([stop(7, 30 + 601, 30 + 601)])));
    expect(tr.update(feed(30)).discarded.vanished_early).toBe(1);
    const ok = new ObservationTracker();
    ok.update(feed(0, trip([stop(7, 30 + 600, 30 + 600)])));
    expect(ok.update(feed(30)).observations).toHaveLength(1);
  });

  it('a skipped stop is logged as skipped with no time, keeping the scheduled time seen earlier', () => {
    const tr = new ObservationTracker();
    tr.update(feed(0, trip([stop(46, 300, 280), stop(47, 400, 380)])));
    tr.update(feed(30, trip([stop(46, null, null, true), stop(47, 400, 380)])));
    const r = tr.update(feed(60, trip([stop(47, 400, 380)])));
    expect(r.observations).toHaveLength(1);
    expect(r.observations[0]).toMatchObject({ wasSkipped: true, observed: null, delaySecs: null });
    expect(r.observations[0]?.scheduled?.equals(at(280))).toBe(true);
  });

  it('a cancelled trip logs every stop as cancelled with no time', () => {
    const tr = new ObservationTracker();
    const canceled = trip([stop(1, null, null, true), stop(7, 900, 900, true)], {
      relationship: 'CANCELED',
    });
    tr.update(feed(0, canceled));
    const r = tr.update(feed(30));
    expect(r.observations).toHaveLength(2);
    expect(r.observations.every((o) => o.wasCanceled && o.observed === null)).toBe(true);
  });

  it('a stop that never had a time and was not skipped is discarded', () => {
    const tr = new ObservationTracker();
    tr.update(feed(0, trip([stop(7, null, null)])));
    expect(tr.update(feed(30)).discarded.no_prediction).toBe(1);
  });

  it('missing scheduled time gives a null delay, not a guess', () => {
    const tr = new ObservationTracker();
    tr.update(feed(0, trip([stop(7, 40, null)])));
    const o = tr.update(feed(30)).observations[0];
    expect(o?.scheduled).toBeNull();
    expect(o?.delaySecs).toBeNull();
  });

  it('ignores a repeated or older snapshot instead of finalising everything in it', () => {
    const tr = new ObservationTracker();
    tr.update(feed(30, trip([stop(7, 40, 30)])));
    expect(tr.update(feed(30)).observations).toEqual([]);
    expect(tr.update(feed(0)).observations).toEqual([]);
    expect(tr.size).toBe(1);
  });

  it('keeps the same trip_id on different service dates apart (after-midnight trips)', () => {
    const tr = new ObservationTracker();
    const yesterday = trip([stop(7, 40, 30)], { startDate: DATE.subtract({ days: 1 }) });
    tr.update(feed(0, yesterday, trip([stop(7, 50, 50)])));
    const r = tr.update(feed(30, trip([stop(7, 50, 50)])));
    expect(r.observations.map((o) => o.serviceDate.toString())).toEqual(['2026-11-24']);
  });

  it('keeps the direction learned earlier if a later snapshot omits it', () => {
    const tr = new ObservationTracker();
    tr.update(feed(0, trip([stop(7, 40, 30)], { directionId: 1 })));
    tr.update(feed(30, trip([stop(7, 45, 30)], { directionId: null })));
    expect(tr.update(feed(60)).observations[0]?.directionId).toBe(1);
  });
});
