import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { indexLive, NO_LIVE } from './live.ts';
import { planNextTrip, type NextTripInput } from './next-trip.ts';
import { decodeTripUpdates } from './rt.ts';
import { parseStaticZip } from './static.ts';
import { indexFeed, timetableOn } from './timetable.ts';

// "Next class from here" (founder decision 2026-12-08): the bus to a class that is not the first
// of its campus block, from the stops near the student (or their home stops), now. Fixture
// ltc/2026-11-30 (routes 02 and 13; live trip ids match its static zip). Monday 2026-11-30,
// Toronto time (UTC−5). Expected values were read from stop_times.txt and the decoded first
// snapshot (feed header 18:47:14) with a throwaway script, not from this code:
//
//   route 02 toward Natural Science, timetable (live at 18:47:14):
//   2314225  DUNDADE2 seq 31 18:53:00 (18:56:25)   NATSCI seq 53 19:17:00 (19:22:18)
//   2314261  DUNDCLK4 seq 18 18:49:01 (18:51:48)   DUNDADE2 seq 37 19:03:00 (19:03:00)
//            ALUMHAL1 seq 57 19:23:04              NATSCI seq 59 19:27:00 (19:25:21)
//   2314226  DUNDADE2 seq 31 19:18:00 (19:27:02)   NATSCI seq 53 19:42:00 (19:53:23)
//   2314262  DUNDCLK4 seq 18 19:19:01 (19:19:57)   DUNDADE2 seq 37 19:33:00 (19:33:00)
//            NATSCI seq 59 19:57:00 (19:55:21)
//
// Building "NS" stands in at the NATSCI stop's position (43.010172, -81.273174); campus walk 3.

const SET = '../../../data/fixtures/ltc/2026-11-30';
const index = indexFeed(
  parseStaticZip(new Uint8Array(readFileSync(new URL(`${SET}/static.zip`, import.meta.url)))),
);
const live = indexLive(
  decodeTripUpdates(
    new Uint8Array(
      readFileSync(new URL(`${SET}/rt/2026-11-30T23-47-38Z/tripUpdates.pb`, import.meta.url)),
    ),
  ),
);
const tt = timetableOn(index, Temporal.PlainDate.from('2026-11-30'));
const at = (hms: string) =>
  Temporal.ZonedDateTime.from(`2026-11-30T${hms}[America/Toronto]`).toInstant();
const clock = (i: Temporal.Instant | undefined) =>
  i?.toZonedDateTimeISO('America/Toronto').toPlainTime().toString();
const hm = (h: number, m: number) => (h * 60 + m) * 60;
const NS = { lat: 43.010172, lon: -81.273174 };

function input(over: Partial<NextTripInput> = {}): NextTripInput {
  return {
    origins: [
      { stopId: 'DUNDADE2', walkMin: 5 },
      { stopId: 'DUNDCLK4', walkMin: 2 },
    ],
    campus: [{ stopId: 'NATSCI', walkMin: 3 }],
    building: NS,
    startSecs: hm(19, 50),
    endSecs: hm(20, 40),
    arriveBufferMin: 10,
    now: at('18:47:38'),
    live,
    ...over,
  };
}

describe('planNextTrip from several origin stops', () => {
  it('picks the latest bus that still arrives by class start − buffer, on live times', () => {
    const r = planNextTrip(tt, input());
    if (r.status !== 'PLANNED') throw new Error(`expected PLANNED, got ${r.status}`);
    expect(clock(r.targetAt)).toBe('19:40:00');
    expect(clock(r.classStartAt)).toBe('19:50:00');
    // 2314261 from DUNDADE2: live 19:03:00 − 5 min walk − 1 min margin; NATSCI 19:25:21 + 3.
    expect(r.primary.option.legs[0]?.tripId).toBe('2314261');
    expect(r.primary.option.from).toEqual({ stopId: 'DUNDADE2', walkMin: 5 });
    expect(r.primary.forecast.live).toBe(true);
    expect(clock(r.primary.forecast.leaveAt)).toBe('18:57:00');
    expect(clock(r.primary.forecast.doorArrivalAt)).toBe('19:28:21');
    expect(r.primary.minutesLate).toBe(0);
    // Backup: earliest arrival among later buses: 2314226 (NATSCI 19:53:23 live, +3 = 19:56:23),
    // 7 min late for 19:50 (rounded up), ahead of 2314262 (19:58:21).
    expect(r.backup?.option.legs[0]?.tripId).toBe('2314226');
    expect(clock(r.backup?.forecast.doorArrivalAt)).toBe('19:56:23');
    expect(r.backup?.minutesLate).toBe(7);
    // DUNDADE2 is about 4 km from Natural Science: no walking hint.
    expect(r.walkInstead).toBeNull();
  });

  it("uses each origin's own walk (only the nearer stop given)", () => {
    const r = planNextTrip(tt, input({ origins: [{ stopId: 'DUNDCLK4', walkMin: 2 }] }));
    if (r.status !== 'PLANNED') throw new Error(`expected PLANNED, got ${r.status}`);
    // 2314261 at DUNDCLK4: live 18:51:48 − 2 − 1 = 18:48:48, still catchable at 18:47:38.
    expect(r.primary.option.legs[0]?.tripId).toBe('2314261');
    expect(clock(r.primary.forecast.leaveAt)).toBe('18:48:48');
    expect(r.backup?.option.legs[0]?.tripId).toBe('2314262');
  });

  it('labels timetabled times as not live without a feed, and drops buses already gone', () => {
    // 18:55: 2314225 at DUNDADE2 meant leaving at 18:47 (gone); 2314261 at 19:03 is next.
    const r = planNextTrip(tt, input({ now: at('18:55:00'), live: NO_LIVE }));
    if (r.status !== 'PLANNED') throw new Error(`expected PLANNED, got ${r.status}`);
    expect(r.primary.forecast.live).toBe(false);
    expect(r.primary.option.legs[0]?.tripId).toBe('2314261');
    expect(clock(r.primary.forecast.leaveAt)).toBe('18:57:00');
    expect(clock(r.primary.forecast.doorArrivalAt)).toBe('19:30:00');
  });

  it('a bus whose leave time passed over a minute ago is not offered', () => {
    // 18:58:01: leaving for 2314261 at DUNDADE2 (18:57:00) is 61 s ago; 2314226 is next.
    const r = planNextTrip(tt, input({ now: at('18:58:01'), live: NO_LIVE }));
    if (r.status !== 'PLANNED') throw new Error(`expected PLANNED, got ${r.status}`);
    expect(r.primary.option.legs[0]?.tripId).toBe('2314226');
  });

  it('when nothing arrives in time, offers the soonest arrival and says how late', () => {
    // Class 19:35 (target 19:25) at 19:00: 2314261 is gone; 2314226 from DUNDADE2 arrives
    // 19:42 + 3 = 19:45, 10 min late. Backup 2314262: 19:57 + 3 = 20:00, 25 min late; of its two
    // boardings (same arrival) the later leave, DUNDADE2 at 19:33 − 6 = 19:27, is kept.
    const r = planNextTrip(
      tt,
      input({ startSecs: hm(19, 35), now: at('19:00:00'), live: NO_LIVE }),
    );
    if (r.status !== 'PLANNED') throw new Error(`expected PLANNED, got ${r.status}`);
    expect(r.primary.option.legs[0]?.tripId).toBe('2314226');
    expect(r.primary.minutesLate).toBe(10);
    expect(r.backup?.option.legs[0]?.tripId).toBe('2314262');
    expect(r.backup?.option.from.stopId).toBe('DUNDADE2');
    expect(r.backup?.minutesLate).toBe(25);
  });

  it('is NO_ROUTE when no bus still to come arrives before the class ends', () => {
    // Class 19:10–19:20 at 18:59: 2314261 (leave 18:57) is gone, 2314226 arrives 19:45.
    const r = planNextTrip(
      tt,
      input({ startSecs: hm(19, 10), endSecs: hm(19, 20), now: at('18:59:00'), live: NO_LIVE }),
    );
    expect(r.status).toBe('NO_ROUTE');
  });

  it('is NO_ROUTE for stops the timetable does not have', () => {
    const r = planNextTrip(tt, input({ origins: [{ stopId: 'NOSUCHSTOP', walkMin: 1 }] }));
    expect(r.status).toBe('NO_ROUTE');
  });

  it('says "or walk" when walking is about as quick (§5.2 step 6)', () => {
    // From ALUMHAL1 (walk 1): 2314261 leaves 19:23:04, NATSCI 19:27 + 3 → 7 min 56 s door to
    // door. Walking: 1 + ceil(481 m × 1.3 ÷ 80) = 1 + 8 = 9 min ≤ 7:56 + 5 min.
    const r = planNextTrip(
      tt,
      input({ origins: [{ stopId: 'ALUMHAL1', walkMin: 1 }], now: at('19:00:00'), live: NO_LIVE }),
    );
    if (r.status !== 'PLANNED') throw new Error(`expected PLANNED, got ${r.status}`);
    expect(r.primary.option.legs[0]?.tripId).toBe('2314261');
    expect(r.walkInstead).toEqual({ minutes: 9 });
  });
});
