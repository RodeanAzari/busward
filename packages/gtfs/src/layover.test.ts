import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { departuresAt } from './departures.ts';
import { expectedDeparture, indexLive, type LiveStop } from './live.ts';
import { forecast, type WatchOption } from './monitor.ts';
import { decodeTripUpdates } from './rt.ts';
import { parseStaticZip } from './static.ts';
import { indexFeed, timetableOn } from './timetable.ts';

// Fixture ltc/2026-11-30 (routes 02, 13): the first set whose static zip is the schedule in force
// when the live snapshots were taken (Monday 2026-11-30, 18:47 Toronto), so trip IDs match.
// Expected values were read from stop_times.txt and the decoded feed with a throwaway script,
// not from this code. All times below are Toronto wall time (UTC−5).
//
// At a timed wait LTC sets a not-yet-tracked trip's departure to the timetabled *arrival*:
//   2314264 (02) seq 17 ARGYMAL2: timetable arrive 20:07, depart 20:17; live departure 20:07
//     with scheduled_time 20:07; the next stop, DUNDCLK4, is predicted at its timetabled 20:17:53.
//   The trip has no bus named (no trip_update.vehicle) and every time equals its scheduled_time,
//   so indexLive reads it as no live data (live.ts); expectedDeparture is tested on its raw event.
// A tracked trip at a timed wait, already later than the timetable:
//   2314261 (02) seq 17 ARGYMAL2: timetable 18:42 / 18:48; live departure 18:49:59, scheduled 18:48.
// An ordinary stop with a genuinely early bus:
//   2314260 (02) seq 59 NATSCI: timetable 19:02; live departure 19:00:21, scheduled 19:02.

const SET = '../../../data/fixtures/ltc/2026-11-30';
const feed = decodeTripUpdates(
  new Uint8Array(
    readFileSync(new URL(`${SET}/rt/2026-11-30T23-47-38Z/tripUpdates.pb`, import.meta.url)),
  ),
);
const live = indexLive(feed);
const index = indexFeed(
  parseStaticZip(new Uint8Array(readFileSync(new URL(`${SET}/static.zip`, import.meta.url)))),
);
const DAY = Temporal.PlainDate.from('2026-11-30');
const at = (hms: string) =>
  Temporal.ZonedDateTime.from(`2026-11-30T${hms}[America/Toronto]`).toInstant();
const clock = (i: Temporal.Instant) =>
  i.toZonedDateTimeISO('America/Toronto').toPlainTime().toString();

function departure(trip: string, seq: number, stopId: string, timetabled: string): string {
  const s: LiveStop = live.at(trip, DAY, seq, stopId);
  if (s.kind !== 'predicted') throw new Error(`expected a prediction, got ${s.kind}`);
  return clock(
    expectedDeparture({ time: s.departAt, scheduled: s.departScheduledAt }, at(timetabled)),
  );
}

describe('expectedDeparture on a real snapshot', () => {
  it('waits for the timetabled departure when LTC predicts the arrival instead', () => {
    const raw = feed.trips
      .find((t) => t.tripId === '2314264')
      ?.stops.find((s) => s.stopSequence === 17)?.departure;
    if (raw == null) throw new Error('fixture changed: 2314264 seq 17 has no departure');
    expect(clock(raw.time)).toBe('20:07:00');
    expect(clock(expectedDeparture(raw, at('20:17:00')))).toBe('20:17:00');
  });

  it('keeps a tracked bus that will leave later than the timetable', () => {
    expect(departure('2314261', 17, 'ARGYMAL2', '18:48:00')).toBe('18:49:59');
  });

  it('keeps an early prediction at an ordinary stop (§5.3)', () => {
    expect(departure('2314260', 59, 'NATSCI', '19:02:00')).toBe('19:00:21');
  });

  it('keeps the prediction when LTC sends no scheduled_time', () => {
    const time = at('20:07:00');
    expect(expectedDeparture({ time, scheduled: null }, at('20:17:00'))).toEqual(time);
  });

  it('keeps a late prediction even when scheduled_time is the arrival', () => {
    // A bus that arrives after its own timetabled departure leaves when it arrives.
    const time = at('20:21:00');
    expect(expectedDeparture({ time, scheduled: at('20:07:00') }, at('20:17:00'))).toEqual(time);
  });
});

describe('the layover rule reaches what the student sees', () => {
  it('departures at ARGYMAL2 show trip 2314264 at 20:17, not 20:07, as scheduled', () => {
    const ds = departuresAt(timetableOn(index, DAY), 'ARGYMAL2', at('20:00:00'), feed, {
      windowMinutes: 20,
    });
    const d = ds.find((x) => x.tripId === '2314264');
    expect(d && { at: clock(d.expectedAt), source: d.timeSource, status: d.status }).toEqual({
      at: '20:17:00',
      source: 'scheduled',
      status: 'scheduled',
    });
  });

  it('the monitor tells a student boarding at ARGYMAL2 to leave for 20:17, not 20:07', () => {
    // 2314264 seq 17 ARGYMAL2 (dep 20:17) → seq 59 NATSCI (arr 20:49), walks 4 and 3 min.
    const option: WatchOption = {
      legs: [
        {
          tripId: '2314264',
          routeId: '02',
          serviceDate: DAY,
          fromStopId: 'ARGYMAL2',
          toStopId: 'NATSCI',
          fromSeq: 17,
          toSeq: 59,
          departAt: at('20:17:00'),
          arriveAt: at('20:49:00'),
        },
      ],
      from: { stopId: 'ARGYMAL2', walkMin: 4 },
      to: { stopId: 'NATSCI', walkMin: 3 },
    };
    const f = forecast(option, live);
    expect({
      departAt: clock(f.departAt),
      leaveAt: clock(f.leaveAt),
      door: clock(f.doorArrivalAt),
      delaySecs: f.delaySecs,
      live: f.live,
      broken: f.broken,
    }).toEqual({
      departAt: '20:17:00',
      leaveAt: '20:12:00', // 20:17 − 4 min walk − 1 min margin (§5.3)
      door: '20:52:00',
      delaySecs: 0,
      live: false, // no bus named yet: LTC's times are the timetable (live.ts)
      broken: null,
    });
  });
});
