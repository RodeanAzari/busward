import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AcademicCalendar, ScheduleItem } from './day.ts';
import { distanceM, type LatLon } from './geo.ts';
import { NO_LIVE, type LiveIndex } from './live.ts';
import { INITIAL_STATE, step, type MonitorState, type StepInput, type Watch } from './monitor.ts';
import { alternativeFinder, planDay, type OutboundPlan } from './plan.ts';
import {
  effectiveWatch,
  positionWalkMin,
  stepWithPosition,
  type PositionContext,
  type TripPosition,
} from './position.ts';
import { parseStaticZip } from './static.ts';
import { indexFeed, timetableOn } from './timetable.ts';

// The real route 2 commute of monitor.test.ts (schedule in force from 2026-11-29, fixture
// ltc/2026-11-25), Monday 2026-11-30, class 9:30, home DUNDADE2 with the set walk 4 min:
//   primary 2314240 dep 8:38 → leave_at 8:38 − 4 − 1 = 8:33, heads-up 8:23.
//   backup  2314205 dep 8:52.
// Walks from a position follow §4.5: straight line × 1.3 ÷ 80 m/min, rounded up:
//   0 m → 0 min; 600 m → 9.75 → 10 min; 2 km → 32.5 → 33 min.
// So 600 m from the stop: leave_at 8:38 − 10 − 1 = 8:27 and heads-up 8:17; at the stop 8:37.

const index = indexFeed(
  parseStaticZip(
    new Uint8Array(
      readFileSync(new URL('../../../data/fixtures/ltc/2026-11-25/static.zip', import.meta.url)),
    ),
  ),
);
const DAY = Temporal.PlainDate.from('2026-11-30');
const hm = (h: number, m = 0) => (h * 60 + m) * 60;
const calendar: AcademicCalendar = {
  terms: [
    { start: Temporal.PlainDate.from('2026-11-29'), end: Temporal.PlainDate.from('2027-02-06') },
  ],
  closures: [],
};
const HOMES = [{ stopId: 'DUNDADE2', walkMin: 4 }];
const CAMPUS = [{ stopId: 'NATSCI', walkMin: 3 }];

function plan(): OutboundPlan & { status: 'PLANNED' } {
  const item: ScheduleItem = {
    id: 'c',
    buildingCode: 'NS',
    weekdays: [1],
    startSecs: hm(9, 30),
    endSecs: hm(10, 20),
    firstDate: DAY,
    lastDate: DAY,
    intervalWeeks: 1,
    exdates: [],
    kind: 'class',
  };
  const day = planDay(timetableOn(index, DAY), {
    items: [item],
    calendar,
    overrides: { skips: [], pausedUntil: null },
    homes: HOMES,
    campusStops: new Map([['NS', CAMPUS]]),
    buildings: new Map(),
    settings: { arriveBufferMin: 10, homeGapMin: 180 },
  });
  const c = day.commutes[0];
  if (c?.kind !== 'outbound' || c.status !== 'PLANNED') throw new Error('expected a plan');
  return c;
}

const at = (hms: string) =>
  Temporal.PlainDateTime.from(`2026-11-30T${hms.padStart(hms.indexOf(':') === 1 ? 5 : 4, '0')}`)
    .toZonedDateTime('America/Toronto')
    .toInstant();
const clock = (i: Temporal.Instant | undefined) =>
  i?.toZonedDateTimeISO('America/Toronto').toPlainTime().toString() ?? null;

const p = plan();
const WATCH: Watch = {
  primary: p.primary,
  backup: p.backup?.option ?? null,
  classStartAt: at('9:30'),
};
const STOP = index.stops.get('DUNDADE2');
if (STOP === undefined) throw new Error('DUNDADE2 missing from the fixture');
const findAlternative = alternativeFinder(timetableOn(index, DAY), HOMES, CAMPUS);

/** A point `m` metres due north of the home stop (exact along a meridian). */
const METRES_PER_DEG = (6_371_008.8 * Math.PI) / 180;
const north = (m: number): LatLon => ({ lat: STOP.lat + m / METRES_PER_DEG, lon: STOP.lon });

const ctxOf = (position: TripPosition | null): PositionContext => ({
  position,
  stopAt: (id) => index.stops.get(id),
});
const fix = (m: number, recordedAt: Temporal.Instant, accuracyM = 10): TripPosition => ({
  ...north(m),
  accuracyM,
  recordedAt,
});

/**
 * At `m` metres until `leave`, then walking straight to the stop at the §4.5 pace (80 ÷ 1.3 m
 * of straight line a minute), sending a fix every poll.
 */
const PACE_M_PER_MIN = 80 / 1.3;
const leavesAt =
  (m: number, leave: string, jitter: (now: Temporal.Instant) => number = () => 0) =>
  (now: Temporal.Instant) => {
    const walked = Math.max(0, now.since(at(leave)).total('minutes')) * PACE_M_PER_MIN;
    return fix(Math.max(0, m - walked + jitter(now)), now);
  };

/**
 * Tick every 30 s from `from` to `to`, as the monitor does. `position(now)` is the latest
 * position stored for the commute at that moment (null: none).
 */
function run(
  from: string,
  to: string,
  position: (now: Temporal.Instant) => TripPosition | null,
  opts: { state?: MonitorState; live?: LiveIndex } = {},
) {
  let state = opts.state ?? INITIAL_STATE;
  let watch = WATCH;
  const sent: string[] = [];
  const phases: string[] = [];
  const told: (number | null | undefined)[] = [];
  for (
    let now = at(from);
    Temporal.Instant.compare(now, at(to)) <= 0;
    now = now.add({ seconds: 30 })
  ) {
    const input: StepInput = {
      now,
      live: opts.live ?? NO_LIVE,
      headsUpMin: 10,
      quietHours: null,
      sentToday: 0,
      findAlternative,
    };
    const r = stepWithPosition(state, watch, input, ctxOf(position(now)));
    if (r.state.phase !== state.phase) phases.push(`${clock(now) ?? ''} ${r.state.phase}`);
    if (r.state.told !== state.told) told.push(r.state.told?.positionWalkMin);
    state = r.state;
    watch = r.watch;
    const m = r.message;
    if (m !== null) {
      sent.push(
        `${clock(now) ?? ''} ${m.kind} ${m.trip?.option.legs[0]?.tripId ?? '-'} leave ${clock(m.trip?.leaveAt) ?? '-'}${m.reason ? ` (${m.reason})` : ''}`,
      );
    }
  }
  return { sent, state, watch, phases, told };
}
/** The same run with the plain monitor step (no positions at all). */
function runPlain(from: string, to: string) {
  let state = INITIAL_STATE;
  let watch = WATCH;
  const sent: string[] = [];
  for (
    let now = at(from);
    Temporal.Instant.compare(now, at(to)) <= 0;
    now = now.add({ seconds: 30 })
  ) {
    const r = step(state, watch, {
      now,
      live: NO_LIVE,
      headsUpMin: 10,
      quietHours: null,
      sentToday: 0,
      findAlternative,
    });
    state = r.state;
    watch = r.watch;
    const m = r.message;
    if (m !== null) {
      sent.push(
        `${clock(now) ?? ''} ${m.kind} ${m.trip?.option.legs[0]?.tripId ?? '-'} leave ${clock(m.trip?.leaveAt) ?? '-'}${m.reason ? ` (${m.reason})` : ''}`,
      );
    }
  }
  return { sent, state, watch };
}

describe('the fixtures used here', () => {
  it('are the real route 2 plan and exact distances', () => {
    expect(WATCH.primary.legs[0]?.tripId).toBe('2314240');
    expect(WATCH.backup?.legs[0]?.tripId).toBe('2314205');
    expect(WATCH.primary.from).toMatchObject({ stopId: 'DUNDADE2', walkMin: 4 });
    expect(distanceM(STOP, north(600))).toBeCloseTo(600, 6);
  });
});

describe('without a usable position, exactly as the plain monitor', () => {
  const plain = runPlain('7:00', '9:00');
  it('the plain monitor alerts at 8:23 and 8:33', () => {
    expect(plain.sent).toEqual([
      '08:23:00 heads_up 2314240 leave 08:33:00',
      '08:33:00 leave_now 2314240 leave 08:33:00',
    ]);
  });
  const cases: [string, (now: Temporal.Instant) => TripPosition | null][] = [
    ['no position', () => null],
    // 2 min is the limit (POSITION_MAX_AGE_SECS); 121 s is one second too old.
    ['a position 121 s old', (now) => fix(600, now.subtract({ seconds: 121 }))],
    // Accuracy must be 100 m or better.
    ['a position with 101 m accuracy', (now) => fix(600, now, 101)],
  ];
  for (const [name, position] of cases) {
    it(`${name}: same alerts, same state, same stored watch`, () => {
      const r = run('7:00', '9:00', position);
      expect(r.sent).toEqual(plain.sent);
      expect(r.state).toEqual(plain.state);
      expect(r.watch).toBe(WATCH);
    });
  }
});

describe('leave_at follows the walk from the position (§5.3 with the §4.5 walk)', () => {
  it('600 m away (10 min walk): heads-up 8:17, leave now 8:27', () => {
    const r = run('7:30', '9:00', leavesAt(600, '8:27'));
    expect(r.sent).toEqual([
      '08:17:00 heads_up 2314240 leave 08:27:00',
      '08:27:00 leave_now 2314240 leave 08:27:00',
    ]);
    // The walk behind each alert is recorded; the stored plan keeps the set walk.
    expect(r.told).toEqual([10, 10]);
    expect(r.watch).toBe(WATCH);
    expect(r.state.phase).toBe('DONE');
  });

  it('at the stop (0 min walk): heads-up 8:27, leave now 8:37', () => {
    const r = run('7:30', '9:00', (now) => fix(0, now));
    expect(r.sent).toEqual([
      '08:27:00 heads_up 2314240 leave 08:37:00',
      '08:37:00 leave_now 2314240 leave 08:37:00',
    ]);
  });

  it('a position 119 s old and 100 m accurate still counts', () => {
    const r = run('7:30', '8:20', (now) => fix(600, now.subtract({ seconds: 119 }), 100));
    expect(r.sent[0]).toBe('08:17:00 heads_up 2314240 leave 08:27:00');
  });

  it('moving away before leaving moves the leave time earlier, once past hysteresis', () => {
    // Heads-up at 8:23 with the set walk (no position yet), then the student is 600 m away
    // from 8:24: leave_at 8:27, 6 min earlier than told (≥ 3 min) → one update.
    const far = leavesAt(600, '8:27');
    const r = run('8:00', '9:00', (now) =>
      Temporal.Instant.compare(now, at('8:24')) >= 0 ? far(now) : null,
    );
    expect(r.sent).toEqual([
      '08:23:00 heads_up 2314240 leave 08:33:00',
      '08:24:00 update 2314240 leave 08:27:00 (moved)',
      '08:27:00 leave_now 2314240 leave 08:27:00',
    ]);
  });
});

describe('a moving phone does not spam', () => {
  it('walking to the stop early, after the heads-up: no update (a told walk never shrinks)', () => {
    // Told at 600 m (walk 10, leave 8:27); the student sets off at 8:18 instead.
    const r = run('8:00', '9:00', leavesAt(600, '8:18'));
    expect(r.sent).toEqual([
      '08:17:00 heads_up 2314240 leave 08:27:00',
      '08:27:00 leave_now 2314240 leave 08:27:00',
    ]);
  });

  it('GPS jitter of ±50 m sends nothing beyond the two alerts', () => {
    let n = 0;
    const offsets = [0, 50, -50, 30, -40, 45, -20];
    const r = run(
      '8:00',
      '9:00',
      leavesAt(600, '8:27', () => offsets[n++ % offsets.length] ?? 0),
    );
    // The heads-up may catch a +50 m fix (walk 11, leave 8:26); after that, no update.
    expect(r.sent).toEqual([
      '08:16:30 heads_up 2314240 leave 08:26:00',
      '08:26:00 leave_now 2314240 leave 08:26:00',
    ]);
  });

  it('when positions stop, the leave time stays as told (no update back to the set walk)', () => {
    // Told at 600 m (walk 10, leave 8:27); the app closes at 8:20, so no fresh position after
    // 8:22. The set walk (4) would give 8:33, 6 min later: that would be an update.
    const r = run('8:00', '9:00', (now) =>
      Temporal.Instant.compare(now, at('8:20')) <= 0 ? fix(600, now) : fix(600, at('8:20')),
    );
    expect(r.sent).toEqual([
      '08:17:00 heads_up 2314240 leave 08:27:00',
      '08:27:00 leave_now 2314240 leave 08:27:00',
    ]);
  });

  it('on the bus (moving away after it left): no switch, no update, done as usual', () => {
    // At the stop until the 8:38 departure, then 2 km away and still sending.
    const r = run('8:00', '9:00', (now) =>
      Temporal.Instant.compare(now, at('8:38')) < 0 ? fix(0, now) : fix(2000, now),
    );
    expect(r.sent).toEqual([
      '08:27:00 heads_up 2314240 leave 08:37:00',
      '08:37:00 leave_now 2314240 leave 08:37:00',
    ]);
    expect(r.phases).toContain('08:43:30 DONE');
  });
});

describe('cannot make the bus from here: switch to the backup once', () => {
  // Leave now at 8:33 with the set walk; at 8:34 the phone is 600 m away (walk 10): by that
  // walk leave_at was 8:27, 7 min ago, and the 8:38 bus has not left. Confirmed on the next
  // poll (8:34:30), the commute moves to the 8:52 backup with leave_at 8:52 − 10 − 1 = 8:41.
  const far = (until: string) => (now: Temporal.Instant) =>
    Temporal.Instant.compare(now, at('8:34')) >= 0 && Temporal.Instant.compare(now, at(until)) <= 0
      ? fix(600, now)
      : Temporal.Instant.compare(now, at('8:34')) >= 0
        ? fix(600, at(until))
        : null;

  it('one "too late" update, then leave now for the backup at 8:41', () => {
    const r = run('8:00', '9:10', far('8:36'));
    expect(r.sent).toEqual([
      '08:23:00 heads_up 2314240 leave 08:33:00',
      '08:33:00 leave_now 2314240 leave 08:33:00',
      '08:34:30 update 2314205 leave 08:41:00 (too_late)',
      '08:41:00 leave_now 2314205 leave 08:41:00',
    ]);
    // The stored backup is now the primary, with its set walk; nothing rewrote it.
    expect(r.watch.primary).toBe(WATCH.backup);
  });

  it('a single far fix (one poll) does not switch', () => {
    const r = run('8:00', '9:00', (now) =>
      clock(now) === '08:34:00' ? fix(600, now) : clock(now) === '08:34:30' ? fix(0, now) : null,
    );
    expect(r.sent).toEqual([
      '08:23:00 heads_up 2314240 leave 08:33:00',
      '08:33:00 leave_now 2314240 leave 08:33:00',
    ]);
  });

  it('one far fix that is never refreshed (the same fix on two polls) does not switch', () => {
    const r = run('8:00', '9:00', (now) =>
      Temporal.Instant.compare(now, at('8:34')) >= 0 ? fix(600, at('8:34')) : null,
    );
    expect(r.sent.filter((s) => s.includes('too_late'))).toEqual([]);
  });

  it('walking as told, with each fix reaching the server 90 s after it was taken: no switch', () => {
    // Sets off at 8:27 from 600 m as told. Every fix is fresh (< 2 min) and new, but 90 s old:
    // judged at now, each would look 90 s late; judged when taken, the student is on time.
    const walking = leavesAt(600, '8:27');
    const r = run('8:00', '9:00', (now) => {
      const taken = now.subtract({ seconds: 90 });
      return { ...walking(taken), recordedAt: taken };
    });
    expect(r.sent.filter((s) => s.includes('too_late'))).toEqual([]);
  });

  it('exactly a minute past (the margin) is still catchable; more is not', () => {
    // 360 m: 5.85 → 6 min walk, leave_at 8:31. At 8:32 that is 60 s past: still "leave now".
    // At 8:32:30 it is 90 s past: confirmed at 8:33, backup leave_at 8:52 − 6 − 1 = 8:45.
    const r = run('8:00', '8:40', (now) =>
      Temporal.Instant.compare(now, at('8:32')) >= 0 ? fix(360, now) : null,
    );
    expect(r.sent).toEqual([
      '08:23:00 heads_up 2314240 leave 08:33:00',
      '08:32:00 leave_now 2314240 leave 08:31:00',
      '08:33:00 update 2314205 leave 08:45:00 (too_late)',
    ]);
  });
});

describe('positionWalkMin and effectiveWatch (GET /v1/today)', () => {
  it('report the walk from a fresh position before the bus leaves, and null otherwise', () => {
    const now = at('8:20');
    expect(positionWalkMin(ctxOf(fix(600, now)), WATCH, now, NO_LIVE)).toBe(10);
    expect(
      positionWalkMin(ctxOf(fix(600, now.subtract({ seconds: 121 }))), WATCH, now, NO_LIVE),
    ).toBeNull();
    expect(positionWalkMin(ctxOf(null), WATCH, now, NO_LIVE)).toBeNull();
    const gone = at('8:38');
    expect(positionWalkMin(ctxOf(fix(600, gone)), WATCH, gone, NO_LIVE)).toBeNull();
  });

  it('effectiveWatch uses the position walk, and is the same watch without one', () => {
    const now = at('8:20');
    expect(
      effectiveWatch(INITIAL_STATE, WATCH, ctxOf(fix(600, now)), now, NO_LIVE).primary.from.walkMin,
    ).toBe(10);
    expect(effectiveWatch(INITIAL_STATE, WATCH, ctxOf(null), now, NO_LIVE)).toBe(WATCH);
  });
});
