import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { departuresAt } from './departures.ts';
import { indexLive } from './live.ts';
import { decodeTripUpdates, type TripUpdatesFeed } from './rt.ts';
import { parseStaticZip } from './static.ts';
import { indexFeed, timetableOn } from './timetable.ts';

// A trip LTC has named no bus for carries the timetable, not a prediction (live.ts, DECISIONS
// 2026-12-02). Fixture ltc/2026-11-30 (routes 02, 13), first snapshot, 18:47:38 Toronto (UTC−5).
// Values read from the decoded feed and VehiclePositions with a throwaway script, not from this code:
//   2314157 (02): no trip_update.vehicle; every time equals its scheduled_time; seq 1 NATSCI 20:44;
//     seq 19 WELLDUN3 SKIPPED.
//   2314155 (02): vehicle 3347, which VehiclePositions shows on 2314261 (the trip before it in the
//     block); seq 1 NATSCI predicted 19:42:00, equal to its scheduled_time (on time, not a copy).
//   2314261 (02): vehicle 3347, in VehiclePositions; seq 17 ARGYMAL2 predicted 18:49:59.

const SET = '../../../data/fixtures/ltc/2026-11-30';
const decode = (): TripUpdatesFeed =>
  decodeTripUpdates(
    new Uint8Array(
      readFileSync(new URL(`${SET}/rt/2026-11-30T23-47-38Z/tripUpdates.pb`, import.meta.url)),
    ),
  );
const feed = decode();
const live = indexLive(feed);
const timetable = timetableOn(
  indexFeed(
    parseStaticZip(new Uint8Array(readFileSync(new URL(`${SET}/static.zip`, import.meta.url)))),
  ),
  Temporal.PlainDate.from('2026-11-30'),
);
const DAY = Temporal.PlainDate.from('2026-11-30');
const at = (hms: string) =>
  Temporal.ZonedDateTime.from(`2026-11-30T${hms}[America/Toronto]`).toInstant();
const clock = (i: Temporal.Instant) =>
  i.toZonedDateTimeISO('America/Toronto').toPlainTime().toString();
const trip = (f: TripUpdatesFeed, id: string) => {
  const t = f.trips.find((x) => x.tripId === id);
  if (t === undefined) throw new Error(`fixture changed: ${id} missing`);
  return t;
};

describe('trip_update.vehicle on a real snapshot', () => {
  it('is decoded: present on tracked and block-assigned trips, absent on the rest', () => {
    expect(trip(feed, '2314261').hasVehicle).toBe(true);
    expect(trip(feed, '2314155').hasVehicle).toBe(true);
    expect(trip(feed, '2314157').hasVehicle).toBe(false);
    // Both kinds are common: this is not a corner case.
    const without = feed.trips.filter((t) => !t.hasVehicle).length;
    expect(without).toBeGreaterThan(20);
    expect(feed.trips.length - without).toBeGreaterThan(20);
  });
});

describe('a trip with no bus named is the timetable, not live data', () => {
  it('reads its timetable copy as no live data', () => {
    expect(live.at('2314157', DAY, 1, 'NATSCI')).toEqual({ kind: 'none' });
  });

  it('still reports its skipped stop (a detour is real information)', () => {
    expect(live.at('2314157', DAY, 19, 'WELLDUN3')).toEqual({ kind: 'skipped' });
  });

  it('keeps an on-time prediction for a trip whose bus is named but still on its previous trip', () => {
    const s = live.at('2314155', DAY, 1, 'NATSCI');
    expect(s.kind).toBe('predicted');
    if (s.kind === 'predicted') expect(clock(s.departAt)).toBe('19:42:00');
  });

  it('keeps a tracked prediction', () => {
    const s = live.at('2314261', DAY, 17, 'ARGYMAL2');
    expect(s.kind).toBe('predicted');
    if (s.kind === 'predicted') expect(clock(s.departAt)).toBe('18:49:59');
  });

  it('keeps a no-vehicle time that differs from the timetable as a prediction', () => {
    const f = decode();
    const s = trip(f, '2314157').stops.find((x) => x.stopSequence === 1);
    if (s?.departure == null) throw new Error('fixture changed: 2314157 seq 1');
    s.departure = { ...s.departure, time: s.departure.time.add({ seconds: 120 }) };
    const got = indexLive(f).at('2314157', DAY, 1, 'NATSCI');
    expect(got.kind).toBe('predicted');
    if (got.kind === 'predicted') expect(clock(got.departAt)).toBe('20:46:00');
  });

  it('does not treat a trip with a bus named as a copy, even when on time everywhere', () => {
    const f = decode();
    const t = trip(f, '2314157');
    t.hasVehicle = true;
    expect(indexLive(f).at('2314157', DAY, 1, 'NATSCI').kind).toBe('predicted');
  });

  it('shows every boardable visit of a no-vehicle trip as scheduled, and none of the others', () => {
    const departures = departuresAt(timetable, 'NATSCI', at('18:45:00'), feed, {
      windowMinutes: 6 * 60,
      limit: Infinity,
    });
    const named = new Map(feed.trips.map((t) => [t.tripId, t.hasVehicle]));
    const seen = { copy: 0, named: 0 };
    for (const d of departures) {
      const hasVehicle = named.get(d.tripId);
      if (hasVehicle === undefined) continue; // not in the feed: scheduled anyway
      if (hasVehicle) {
        expect(d.timeSource, d.tripId).toBe('live');
        seen.named++;
      } else {
        expect(d.timeSource, d.tripId).toBe('scheduled');
        expect(d.expectedAt.toString(), d.tripId).toBe(d.scheduledAt.toString());
        seen.copy++;
      }
    }
    expect(seen.copy).toBeGreaterThan(5);
    expect(seen.named).toBeGreaterThan(1);
  });
});
