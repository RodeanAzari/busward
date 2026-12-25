import { readFileSync } from 'node:fs';
import { serviceTimeToInstant } from '@busward/shared';
import { describe, expect, it } from 'vitest';
import { parseStaticZip } from './static.ts';
import { canAlight, canBoard, indexFeed, timetableOn, type Timetable } from './timetable.ts';

const date = (s: string) => Temporal.PlainDate.from(s);
const local = (i: Temporal.Instant) => i.toZonedDateTimeISO('America/Toronto').toString();

// Real LTC schedule in force 2026-11-29 to 2027-02-06, routes 02, 04, 10, 17.
const feed = parseStaticZip(
  new Uint8Array(
    readFileSync(new URL('../../../data/fixtures/ltc/2026-11-25/static.zip', import.meta.url)),
  ),
);
const index = indexFeed(feed);

const tripIdsAt = (tt: Timetable, stopId: string) =>
  new Set((tt.visits.get(stopId) ?? []).map((v) => v.trip.trip.tripId));
const visit = (tt: Timetable, stopId: string, tripId: string) =>
  (tt.visits.get(stopId) ?? []).find((v) => v.trip.trip.tripId === tripId);

describe('timetableOn (real LTC feed)', () => {
  // Monday 2026-11-30 runs services 2 (weekday rule) and 11802 (calendar_dates addition).
  //   2314240 (service 2):     2314240, 8:38:00, 8:38:00,DUNDADE2,37,,0,0,1
  //   2394464 (service 11802): 2394464, 8:04:00, 8:04:00,DUNDADE2,31,,0,0,1
  //   Saturday service 3 does not run.
  const monday = timetableOn(index, date('2026-11-30'));

  it("includes the weekday and the day's added services, not the weekend ones", () => {
    const at = tripIdsAt(monday, 'DUNDADE2');
    expect(at.has('2314240')).toBe(true);
    expect(at.has('2394464')).toBe(true);
    const ownDay = monday.trips.filter((t) => t.serviceDate.equals(date('2026-11-30')));
    // 3302 and 3602 also run, but have no trips on the four fixture routes.
    expect(new Set(ownDay.map((t) => t.trip.serviceId))).toEqual(new Set(['2', '11802']));
    // Sunday's trips are present only as the previous service day (offset −24 h).
    const sunday = monday.trips.filter((t) => t.trip.serviceId === '4');
    expect(sunday.length).toBeGreaterThan(0);
    expect(sunday.every((t) => t.offsetSecs === -86_400)).toBe(true);
  });

  it('keeps service-day seconds for trips on the plan date', () => {
    const v = visit(monday, 'DUNDADE2', '2314240');
    expect(v?.departSecs).toBe(8 * 3600 + 38 * 60);
    expect(v?.trip.offsetSecs).toBe(0);
    expect(v?.trip.serviceDate.toString()).toBe('2026-11-30');
  });

  it('sorts the visits at a stop by departure', () => {
    const secs = (monday.visits.get('DUNDADE2') ?? []).map((v) => v.departSecs);
    expect(secs.length).toBeGreaterThan(50);
    expect(secs).toEqual([...secs].sort((a, b) => a - b));
  });

  it("includes the previous service day's trips that run past midnight", () => {
    // Monday's 2314272 runs after midnight, into Tuesday morning:
    //   2314272,25:13:00,25:13:00,DUNDADE2,31,,0,0,1
    const tuesday = timetableOn(index, date('2026-12-01'));
    const v = visit(tuesday, 'DUNDADE2', '2314272');
    expect(v?.trip.serviceDate.toString()).toBe('2026-11-30');
    expect(v?.trip.offsetSecs).toBe(-86_400);
    expect(v?.departSecs).toBe(25 * 3600 + 13 * 60 - 86_400); // 01:13 Tuesday
    expect(local(serviceTimeToInstant(date('2026-12-01'), v?.departSecs ?? NaN))).toBe(
      '2026-12-01T01:13:00-05:00[America/Toronto]',
    );
  });

  it('uses holiday service on Christmas Day (calendar_dates removes 2, adds 6)', () => {
    // 6,20261225,1 and 2,20261225,2 in calendar_dates.txt.
    const xmas = timetableOn(index, date('2026-12-25'));
    const today = xmas.trips.filter((t) => t.serviceDate.equals(date('2026-12-25')));
    expect(new Set(today.map((t) => t.trip.serviceId))).toEqual(new Set(['6']));
    expect(tripIdsAt(xmas, 'DUNDADE2').has('2324086')).toBe(true); // service 6
  });

  it('is empty outside the calendar range', () => {
    expect(timetableOn(index, date('2026-11-27')).trips).toEqual([]);
  });
});

describe('timetableOn across DST changes', () => {
  // Real trip 2314272 (service 2) with a calendar moved onto the DST weekends; the stop
  // times are untouched. The previous day's origin is 23 h (spring) or 25 h (fall) earlier.
  const everyDay = (start: string, end: string) =>
    indexFeed({
      ...feed,
      calendar: [
        {
          serviceId: '2',
          days: [true, true, true, true, true, true, true],
          start: date(start),
          end: date(end),
        },
      ],
      calendarDates: [],
    });

  it('spring forward: Saturday 25:13 is Sunday 01:13 EST, 7 980 s after the 23:00 origin', () => {
    const tt = timetableOn(everyDay('2027-03-13', '2027-03-13'), date('2027-03-14'));
    const v = visit(tt, 'DUNDADE2', '2314272');
    expect(v?.trip.offsetSecs).toBe(-82_800);
    expect(v?.departSecs).toBe(7_980);
    expect(local(serviceTimeToInstant(date('2027-03-14'), v?.departSecs ?? NaN))).toBe(
      '2027-03-14T01:13:00-05:00[America/Toronto]',
    );
  });

  it('fall back: Saturday 25:13 is Sunday 01:13 EDT, 780 s after the 01:00 EDT origin', () => {
    const tt = timetableOn(everyDay('2026-10-31', '2026-10-31'), date('2026-11-01'));
    const v = visit(tt, 'DUNDADE2', '2314272');
    expect(v?.trip.offsetSecs).toBe(-90_000);
    expect(v?.departSecs).toBe(780);
    expect(local(serviceTimeToInstant(date('2026-11-01'), v?.departSecs ?? NaN))).toBe(
      '2026-11-01T01:13:00-04:00[America/Toronto]',
    );
  });
});

describe('canBoard / canAlight (pickup_type, drop_off_type)', () => {
  const rows = (stopId: string, tripId: string) =>
    feed.stopTimes.filter((s) => s.stopId === stopId && s.tripId === tripId);

  it('no boarding at the last stop, alighting allowed', () => {
    // 2314240, 9:04:00, 9:04:00,NATSCI,59,,1,0,1
    const [natsci] = rows('NATSCI', '2314240');
    expect(natsci && canBoard(natsci)).toBe(false);
    expect(natsci && canAlight(natsci)).toBe(true);
  });

  it('no alighting at the first stop, boarding allowed', () => {
    // 2314161,23:22:00,23:22:00,NATSCI,1,,0,1,1
    const [natsci] = rows('NATSCI', '2314161');
    expect(natsci && canBoard(natsci)).toBe(true);
    expect(natsci && canAlight(natsci)).toBe(false);
  });

  it('neither at a short-turn terminus that is pickup 1 and drop-off 1', () => {
    // 2314953,17:53:00,17:53:00,SOUTERNE,12,,1,1,1
    const [st] = rows('SOUTERNE', '2314953');
    expect(st && canBoard(st)).toBe(false);
    expect(st && canAlight(st)).toBe(false);
  });

  it('treats "phone agency" and "ask driver" (2, 3) as allowed', () => {
    const base = { tripId: 't', stopSequence: 1, stopId: 's', arrivalSecs: 0, departureSecs: 0 };
    expect(canBoard({ ...base, pickupType: 2, dropOffType: 3 })).toBe(true);
    expect(canAlight({ ...base, pickupType: 2, dropOffType: 3 })).toBe(true);
  });
});
