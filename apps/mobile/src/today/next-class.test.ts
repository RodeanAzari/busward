import { WALK_HINT_MARGIN_SECS } from '@busward/gtfs/plan';
import { NextTripResponse, ScheduleItem, type Skip } from '@busward/shared';
import { describe, expect, it } from 'vitest';
import { academicCalendar } from '../campus/calendar';
import {
  ALREADY_THERE_WALK_MIN,
  alreadyThere,
  awayFromCampus,
  laterClassNow,
  nextTripView,
  returnToSkipWhenAway,
  walkToBuilding,
  WALK_HINT_MARGIN_MIN,
} from './next-class';

// "Next class from here" (founder decision 2026-12-08). Thursday 2026-11-26, a teaching day in
// Western's fall term (data/campus/academic-calendar.json); EST, so 9:30 Toronto is 14:30Z.

const DATE = '2026-11-26';
const ids = {
  a: '11111111-1111-4111-8111-111111111111',
  b: '22222222-2222-4222-8222-222222222222',
  c: '33333333-3333-4333-8333-333333333333',
};
const cls = (id: string, start: number, end: number, building = 'NS'): ScheduleItem =>
  ScheduleItem.parse({
    id,
    label: 'CALC 1000',
    building_code: building,
    weekdays: [4],
    start_secs: start * 3600,
    end_secs: end * 3600,
    first_date: '2026-09-08',
    last_date: '2026-12-08',
  });
// Block 1: 9:30–10:30 then 12:00–13:00 (gap 90 min < 180). Block 2: 17:00 (gap 4 h).
const A = cls(ids.a, 9.5, 10.5);
const B = cls(ids.b, 12, 13, 'SSC');
const C = cls(ids.c, 17, 18);
const at = (hm: string) => Date.parse(`${DATE}T${hm}:00-05:00`);

const args = (now: number, over: Partial<Parameters<typeof laterClassNow>[0]> = {}) => ({
  items: [A, B, C],
  skips: [] as Skip[],
  homeGapMin: 180,
  pausedUntil: null,
  calendar: academicCalendar,
  date: DATE,
  commuteItemIds: new Set([ids.a, ids.c]),
  now,
  ...over,
});

describe('laterClassNow: when the card is offered', () => {
  it('offers a later class from the start of its block’s first class until its own start', () => {
    expect(laterClassNow(args(at('09:29')))).toBeNull(); // A is next: it has its own commute
    expect(laterClassNow(args(at('09:30')))?.id).toBe(ids.b); // window opens with A
    expect(laterClassNow(args(at('11:59')))?.id).toBe(ids.b);
    expect(laterClassNow(args(at('12:00')))).toBeNull(); // B has started; C is next
  });

  it('offers a class hours away once the block has begun (founder report 2026-12-09)', () => {
    // At home at 11:50 with the 15:00 class still to come: the 2026-12-08 window (90 min) left
    // Today showing only the trip home until 13:30.
    const late = cls(ids.b, 15, 16, 'SSC');
    const over = { items: [A, late], homeGapMin: 300, commuteItemIds: new Set([ids.a]) };
    expect(laterClassNow(args(at('11:50'), over))?.id).toBe(ids.b);
    expect(laterClassNow(args(at('09:29'), over))).toBeNull();
  });

  it('never offers the first class of a block (it has its own commute)', () => {
    expect(laterClassNow(args(at('09:00')))).toBeNull(); // A, first of block 1
    expect(laterClassNow(args(at('16:00')))).toBeNull(); // C, first of block 2
    // Even with a later time window the first class is never offered.
    expect(laterClassNow(args(at('09:29'), { commuteItemIds: new Set() }))).toBeNull();
  });

  it('follows the server when a class already has a commute (its block’s first was skipped)', () => {
    const skips: Skip[] = [{ date: DATE, item_id: ids.a }];
    // With A skipped, B starts the block and the server plans a commute for it.
    expect(laterClassNow(args(at('11:00'), { skips }))).toBeNull();
    expect(
      laterClassNow(args(at('11:00'), { commuteItemIds: new Set([ids.b, ids.c]) })),
    ).toBeNull();
  });

  it('offers nothing when the class or the day is skipped, while paused, or off-calendar', () => {
    expect(
      laterClassNow(args(at('11:00'), { skips: [{ date: DATE, item_id: ids.b }] })),
    ).toBeNull();
    expect(laterClassNow(args(at('11:00'), { skips: [{ date: DATE, item_id: null }] }))).toBeNull();
    expect(laterClassNow(args(at('11:00'), { pausedUntil: '2026-11-27' }))).toBeNull();
    expect(laterClassNow(args(at('11:00'), { pausedUntil: DATE }))?.id).toBe(ids.b);
    // Winter reading week (2027-02-13 to 2027-02-21 in the calendar file) is not a class day.
    const rw = '2027-02-17';
    const wed = (id: string, s: number, e: number) => ({
      ...cls(id, s, e),
      weekdays: [3],
      first_date: '2027-01-05',
      last_date: '2027-04-07',
    });
    expect(
      laterClassNow({
        ...args(Date.parse(`${rw}T11:00:00-05:00`)),
        items: [wed(ids.a, 9.5, 10.5), wed(ids.b, 12, 13)],
        date: rw,
        commuteItemIds: new Set(),
      }),
    ).toBeNull();
  });

  it('waits for the schedule, skips and settings', () => {
    expect(laterClassNow(args(at('11:00'), { items: undefined }))).toBeNull();
    expect(laterClassNow(args(at('11:00'), { skips: undefined }))).toBeNull();
    expect(laterClassNow(args(at('11:00'), { homeGapMin: undefined }))).toBeNull();
  });

  it('uses the student’s home gap: with a 60 min gap B starts its own block', () => {
    expect(laterClassNow(args(at('11:00'), { homeGapMin: 60 }))).toBeNull();
  });
});

describe('returnToSkipWhenAway: the trip home of a student who is not on campus', () => {
  // Block 1 (A 9:30, B 12:00) goes home after B; Block 2 (C 17:00) after C.
  const home = (item: ScheduleItem, canSkip = true) => ({
    id: 'plan-1',
    kind: 'return' as const,
    item,
    canSkip,
  });
  const ask = (now: number, commute: Parameters<typeof returnToSkipWhenAway>[0]['commute']) =>
    returnToSkipWhenAway({ ...args(now), commute });

  it('skips only once every class of the block has started: earlier, the student may go in', () => {
    expect(ask(at('11:50'), home(B))).toBeNull(); // B still to come
    expect(ask(at('11:59'), home(B))).toBeNull();
    expect(ask(at('12:00'), home(B))).toBe('plan-1');
    expect(ask(at('16:30'), home(B))).toBe('plan-1');
  });

  it('looks at the block of the trip home, not the day: C’s trip waits for C', () => {
    expect(ask(at('16:59'), home(C))).toBeNull();
    expect(ask(at('17:00'), home(C))).toBe('plan-1');
  });

  it('a class inside a longer one counts: the block’s last class to start decides', () => {
    // A 9:30–13:00 holds B 11:00–12:00; B starts last though A ends last (A gets the trip home).
    const long = cls(ids.a, 9.5, 13);
    const inner = cls(ids.b, 11, 12, 'SSC');
    const commute = home(long);
    const over = { items: [long, inner, C] };
    expect(returnToSkipWhenAway({ ...args(at('10:59'), over), commute })).toBeNull();
    expect(returnToSkipWhenAway({ ...args(at('11:00'), over), commute })).toBe('plan-1');
  });

  it('never touches an outbound trip, one that can no longer be skipped, or before loading', () => {
    expect(ask(at('13:00'), { ...home(B), kind: 'outbound' })).toBeNull();
    expect(ask(at('13:00'), home(B, false))).toBeNull(); // "leave now" already sent
    expect(ask(at('13:00'), null)).toBeNull();
    expect(ask(at('13:00'), { ...home(B), item: null })).toBeNull(); // class deleted
    expect(
      returnToSkipWhenAway({ ...args(at('13:00'), { items: undefined }), commute: home(B) }),
    ).toBeNull();
  });

  it('a class no longer on today (skipped) has no block: nothing is skipped', () => {
    const skips: Skip[] = [{ date: DATE, item_id: ids.b }];
    expect(returnToSkipWhenAway({ ...args(at('13:00'), { skips }), commute: home(B) })).toBeNull();
  });
});

describe('already there', () => {
  // Natural Science (43.010172, -81.273174, the NATSCI stop) and two points due north.
  const NS = { lat: 43.010172, lon: -81.273174 };
  const north = (m: number) => ({ lat: NS.lat + m / 111_195, lon: NS.lon });
  it('is within a 10 min walk (§4.5 estimate) of the building', () => {
    expect(ALREADY_THERE_WALK_MIN).toBe(10);
    expect(walkToBuilding(north(600), NS)).toBe(10); // 600 × 1.3 ÷ 80 = 9.75 → 10
    expect(alreadyThere(walkToBuilding(north(600), NS))).toBe(true);
    expect(walkToBuilding(north(620), NS)).toBe(11);
    expect(alreadyThere(walkToBuilding(north(620), NS))).toBe(false);
  });

  it('away from campus means past that walk from every building, never with no buildings', () => {
    const far = { lat: NS.lat + 0.03, lon: NS.lon }; // about 3.3 km north
    const campus = [NS, north(2000)];
    expect(awayFromCampus(far, campus)).toBe(true);
    expect(awayFromCampus(north(1500), campus)).toBe(false); // 500 m from the second building
    expect(awayFromCampus(north(620), [NS])).toBe(true);
    expect(awayFromCampus(north(600), [NS])).toBe(false);
    expect(awayFromCampus(far, [])).toBe(false);
  });
});

// Two buses: the first live (2 min late), the backup timetabled.
const choice = (trip: string, dep: string, door: string, live: boolean, late: number) => ({
  option: {
    kind: 'direct' as const,
    leave_at: `${DATE}T${dep}:00Z`,
    door_arrival_at: `${DATE}T${door}:00Z`,
    legs: [
      {
        trip_id: trip,
        route_id: '02',
        service_date: DATE,
        from_stop_id: 'DUNDADE2',
        to_stop_id: 'NATSCI',
        depart_at: `${DATE}T${dep}:00Z`,
        arrive_at: `${DATE}T${door}:00Z`,
      },
    ],
  },
  forecast: live
    ? {
        trip_id: trip,
        departs_at: `${DATE}T16:42:00Z`,
        leave_at: `${DATE}T16:36:00Z`,
        door_arrival_at: `${DATE}T16:58:00Z`,
        problem: null,
        time_source: 'live' as const,
        scheduled_reason: null,
      }
    : {
        trip_id: trip,
        departs_at: `${DATE}T${dep}:00Z`,
        leave_at: `${DATE}T${dep}:00Z`,
        door_arrival_at: `${DATE}T${door}:00Z`,
        problem: null,
        time_source: 'scheduled' as const,
        scheduled_reason: 'feed_stale' as const,
      },
  minutes_late: late,
});
const response = (over: Partial<NextTripResponse> = {}) =>
  NextTripResponse.parse({
    item_id: ids.b,
    as_of: `${DATE}T16:30:00Z`,
    realtime_as_of: `${DATE}T16:29:50Z`,
    class_start_at: `${DATE}T17:00:00Z`,
    target_at: `${DATE}T16:50:00Z`,
    status: 'planned',
    primary: choice('2314261', '16:40', '16:55', true, 0),
    backup: choice('2314226', '16:55', '17:10', false, 10),
    walk_instead_minutes: null,
    ...over,
  });

describe('nextTripView: what the card says', () => {
  it('shows live times as live and timetabled ones as scheduled (§5.5)', () => {
    const v = nextTripView(response(), 'nearby', null);
    expect(v.bus?.live).toEqual({ kind: 'live', delaySecs: 120 });
    expect(v.bus?.leaveAt).toBe(`${DATE}T16:36:00Z`);
    expect(v.backup?.bus.live).toEqual({ kind: 'scheduled' });
    expect(v.backup?.minutesLate).toBe(10);
    expect(v.feed).toBe('live');
    expect(nextTripView(response({ realtime_as_of: null }), 'home', null).feed).toBe('not_live');
  });

  it('keeps the server’s walk hint without a position', () => {
    expect(nextTripView(response({ walk_instead_minutes: 9 }), 'home', null).walkMinutes).toBe(9);
  });

  it('with a position, offers walking when it is within 5 min of the bus door to door', () => {
    // Live bus: leave 16:36, door 16:58 → 22 min; walking up to 27 min is offered.
    expect(WALK_HINT_MARGIN_MIN * 60).toBe(WALK_HINT_MARGIN_SECS);
    expect(nextTripView(response(), 'nearby', 27).walkMinutes).toBe(27);
    expect(nextTripView(response(), 'nearby', 28).walkMinutes).toBeNull();
    // The phone's own walk replaces the server's hint from the stop.
    expect(nextTripView(response({ walk_instead_minutes: 9 }), 'nearby', 30).walkMinutes).toBe(
      null,
    );
  });

  it('with no bus, says how long walking takes when the phone knows', () => {
    const none = response({ status: 'no_route', primary: null, backup: null });
    expect(nextTripView(none, 'nearby', 35)).toMatchObject({ bus: null, walkMinutes: 35 });
    expect(nextTripView(none, 'home', null)).toMatchObject({ bus: null, walkMinutes: null });
  });
});
