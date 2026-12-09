import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AcademicCalendar, ScheduleItem } from './day.ts';
import {
  LAST_BUS_LEAD_SECS,
  LAST_BUS_MAX_GAP_SECS,
  LAST_BUS_MIN_GAP_SECS,
  lateEnough,
  stepLastBus,
  type LastBusInput,
  type LastBusMessage,
  type LastBusWatch,
} from './last-bus.ts';
import { NO_LIVE, type LiveIndex, type LiveStop } from './live.ts';
import { MAX_PER_DAY } from './monitor.ts';
import { planDay, type ReturnPlan } from './plan.ts';
import { parseStaticZip } from './static.ts';
import { indexFeed, timetableOn } from './timetable.ts';

// The real route 2 return of return-alert.test.ts (fixture ltc/2026-11-25, schedule from
// 2026-11-29), Monday 2026-11-30, NATSCI (walk 3) → DUNDADE1 near home DUNDADE2 (walk 4).
// Tonight's last bus home, from stop_times.txt: trip 2314199, NATSCI (seq 1) at 25:08, i.e.
// 1:08 on 2026-12-01 (after midnight, still Monday's service day). Leave-by (§5.3: departure −
// 3 min walk to the stop − 1 min margin) = 1:04, so the warning is due at 0:49.

const index = indexFeed(
  parseStaticZip(
    new Uint8Array(
      readFileSync(new URL('../../../data/fixtures/ltc/2026-11-25/static.zip', import.meta.url)),
    ),
  ),
);
const DAY = Temporal.PlainDate.from('2026-11-30');
const tt = timetableOn(index, DAY);
const hm = (h: number, m = 0) => (h * 60 + m) * 60;
const calendar: AcademicCalendar = {
  terms: [
    { start: Temporal.PlainDate.from('2026-11-29'), end: Temporal.PlainDate.from('2027-02-06') },
  ],
  closures: [],
};

function returnPlan(startSecs: number, endSecs: number): ReturnPlan & { status: 'PLANNED' } {
  const item: ScheduleItem = {
    id: 'c',
    buildingCode: 'NS',
    weekdays: [1],
    startSecs,
    endSecs,
    firstDate: DAY,
    lastDate: DAY,
    intervalWeeks: 1,
    exdates: [],
    kind: 'class',
  };
  const day = planDay(tt, {
    items: [item],
    calendar,
    overrides: { skips: [], pausedUntil: null },
    homes: [{ stopId: 'DUNDADE2', walkMin: 4 }],
    campusStops: new Map([['NS', [{ stopId: 'NATSCI', walkMin: 3 }]]]),
    buildings: new Map(),
    settings: { arriveBufferMin: 10, homeGapMin: 180 },
  });
  const c = day.commutes[1];
  if (c?.kind !== 'return' || c.status !== 'PLANNED') throw new Error('expected a return plan');
  return c;
}

/** Local wall time "H:MM[:SS]" on 2026-11-30, or a full "YYYY-MM-DDTHH:MM" → instant. */
const at = (t: string) =>
  Temporal.PlainDateTime.from(t.includes('T') ? t : `2026-11-30T${t.padStart(5, '0')}`)
    .toZonedDateTime('America/Toronto')
    .toInstant();
const clock = (i: Temporal.Instant) =>
  i.toZonedDateTimeISO('America/Toronto').toPlainDateTime().toString().replace('2026-11-30T', '');
const dec1 = (t: string) => `2026-12-01T${t.padStart(5, '0')}`;

/** Class 22:30–23:30: out at 23:30, last bus leave-by 1:04 is 94 min later: a late day. */
const EVENING = returnPlan(hm(22, 30), hm(23, 30));
/** Class 10:30–11:20: the last bus is almost 14 hours later. */
const MORNING = returnPlan(hm(10, 30), hm(11, 20));
const LAST_DEPARTS = EVENING.lastBus.legs[0]?.departAt ?? Temporal.Instant.from('1970-01-01Z');

function live(entries: Record<string, LiveStop>): LiveIndex {
  return {
    at: (trip, date, seq) =>
      (date.equals(DAY) ? entries[`${trip}|${String(seq)}`] : undefined) ?? { kind: 'none' },
  };
}
const predicted = (dep: string): LiveStop => ({
  kind: 'predicted',
  departAt: at(dep),
  departScheduledAt: null,
  arriveAt: at(dep),
});
const input = (now: string, over: Partial<LastBusInput> = {}): LastBusInput => ({
  now: at(now),
  live: NO_LIVE,
  quietHours: null,
  sentToday: 0,
  ...over,
});

/**
 * Poll every 30 s from `from` to `to` like the monitor loop, which stops asking once a warning
 * has been sent (notification_log holds the key). Returns the sends with their times.
 */
function run(plan: LastBusWatch, from: string, to: string, over: Partial<LastBusInput> = {}) {
  const sent: { at: string; m: LastBusMessage }[] = [];
  for (
    let now = at(from);
    Temporal.Instant.compare(now, at(to)) <= 0 && sent.length === 0;
    now = now.add({ seconds: 30 })
  ) {
    const r = stepLastBus(plan, { ...input('0:00', over), now });
    if (r.action === 'send') sent.push({ at: clock(now), m: r.message });
  }
  return sent;
}
function only(sent: { m: LastBusMessage }[]): LastBusMessage {
  expect(sent).toHaveLength(1);
  const m = sent[0]?.m;
  if (!m) throw new Error('no message');
  return m;
}
/** The evening plan with the class ending at another local time. */
const endingAt = (t: string): LastBusWatch => ({ ...EVENING, readyAt: at(t) });

describe('the plans used here', () => {
  it('are the real route 2 last bus, 1:08 after midnight', () => {
    expect(EVENING.lastBus.legs[0]?.tripId).toBe('2314199');
    expect(clock(LAST_DEPARTS)).toBe(dec1('01:08:00'));
    // The planner's leave time has no margin; the warning's leave-by (forecast) does.
    expect(clock(EVENING.lastBus.leaveAt)).toBe(dec1('01:05:00'));
    expect(clock(EVENING.readyAt)).toBe('23:30:00');
    expect(MORNING.lastBus.legs[0]?.tripId).toBe('2314199');
  });
});

describe('lateEnough: only when the last bus leaves soon after the last class', () => {
  it('94 min after the class: late', () => {
    expect(lateEnough(EVENING)).toBe('late');
  });
  it('13 h 44 min after a morning class: not late, and nothing is ever sent', () => {
    expect(lateEnough(MORNING)).toBe('not_late');
    expect(run(MORNING, '11:00', dec1('01:10'))).toEqual([]);
  });
  it('boundaries: 120 min is late, 120.5 is not; 30 min is late, 29.5 is the digest’s', () => {
    // Leave-by 1:04.
    expect(lateEnough(endingAt('23:04'))).toBe('late');
    expect(lateEnough(endingAt('23:03:30'))).toBe('not_late');
    expect(lateEnough(endingAt(dec1('00:34')))).toBe('late');
    expect(lateEnough(endingAt(dec1('00:34:30')))).toBe('digest_covers');
    expect(LAST_BUS_MAX_GAP_SECS).toBe(120 * 60);
    expect(LAST_BUS_MIN_GAP_SECS).toBe(30 * 60);
  });
  it('is judged on the timetable: a late bus does not turn a 2-hour gap into a late day', () => {
    const plan = endingAt('23:03:30');
    const r = stepLastBus(
      plan,
      input(dec1('00:50'), { live: live({ '2314199|1': predicted(dec1('01:00')) }) }),
    );
    expect(r).toEqual({ action: 'none', why: 'not_late' });
  });
  it('a class ending 10 min before leave-by: the digest already said "leave by"', () => {
    expect(stepLastBus(endingAt(dec1('00:54')), input(dec1('00:54')))).toEqual({
      action: 'none',
      why: 'digest_covers',
    });
  });
});

describe('stepLastBus: one warning 15 min before leave-by', () => {
  it('on the timetable: sent at 0:49, past midnight, scheduled-labelled', () => {
    const m = only(run(EVENING, '23:00', dec1('01:30')));
    expect(LAST_BUS_LEAD_SECS).toBe(15 * 60);
    expect(run(EVENING, '23:00', dec1('01:30'))[0]?.at).toBe(dec1('00:49:00'));
    expect(m).toMatchObject({ kind: 'return', sequence: 1, ok: true, held: null });
    expect(m.trip.live).toBe(false);
    expect(clock(m.trip.leaveAt)).toBe(dec1('01:04:00'));
    // Delivery waits at most until leave-by: 15 min.
    expect(m.ttlSecs).toBe(15 * 60);
  });

  it('says nothing at 0:48:30', () => {
    expect(stepLastBus(EVENING, input(dec1('00:48:30')))).toEqual({ action: 'wait' });
  });

  it('a bus 10 min late moves the warning 10 min later (0:59)', () => {
    const l = live({ '2314199|1': predicted(dec1('01:18')) });
    const sent = run(EVENING, '23:00', dec1('01:30'), { live: l });
    expect(sent[0]?.at).toBe(dec1('00:59:00'));
    expect(only(sent).trip).toMatchObject({ live: true, delaySecs: 600 });
  });

  it('a bus 4 min early moves it 4 min earlier (0:45)', () => {
    const l = live({ '2314199|1': predicted(dec1('01:04')) });
    expect(run(EVENING, '23:00', dec1('01:30'), { live: l })[0]?.at).toBe(dec1('00:45:00'));
  });

  it('never before the class has ended, even for a bus running very early', () => {
    // Class ends 0:30 (gap 34 min); the bus is predicted 20 min early: leave-by 0:44, so
    // 15 min before is 0:29, still in class. First send at the class end.
    const plan = endingAt(dec1('00:30'));
    const l = live({ '2314199|1': predicted(dec1('00:48')) });
    expect(run(plan, '23:00', dec1('01:30'), { live: l })[0]?.at).toBe(dec1('00:30:00'));
  });

  it('first seen after leave-by (server down): nothing, no late warning', () => {
    expect(stepLastBus(EVENING, input(dec1('01:04:30')))).toEqual({
      action: 'none',
      why: 'too_late',
    });
    expect(run(EVENING, dec1('01:04:30'), dec1('02:00'))).toEqual([]);
  });

  it('first seen 1 min before leave-by: still sent, with a 60 s TTL floor', () => {
    const r = stepLastBus(EVENING, input(dec1('01:03:30')));
    expect(r.action === 'send' && r.message.ttlSecs).toBe(60);
    const s = stepLastBus(EVENING, input(dec1('01:04')));
    expect(s.action === 'send' && s.message.ttlSecs).toBe(60);
  });

  it('the TTL runs to leave-by in between (5 min before: 300 s)', () => {
    const r = stepLastBus(EVENING, input(dec1('00:59')));
    expect(r.action === 'send' && r.message.ttlSecs).toBe(300);
  });
});

describe('stepLastBus: a last bus that will not come is never pointed to', () => {
  const broken: [string, LiveStop][] = [
    ['canceled', { kind: 'canceled' }],
    ['skipped', { kind: 'skipped' }],
    ['passed', { kind: 'passed' }],
  ];
  it.each(broken)('%s: sent at the usual time, marked not ok with the reason', (reason, stop) => {
    const sent = run(EVENING, '23:00', dec1('01:30'), { live: live({ '2314199|1': stop }) });
    expect(sent[0]?.at).toBe(dec1('00:49:00'));
    const m = only(sent);
    expect(m.ok).toBe(false);
    expect(m.trip.broken?.reason).toBe(reason);
  });

  it('a bus that left early as planned is not reported after its leave-by', () => {
    const l = live({ '2314199|1': { kind: 'passed' } });
    expect(stepLastBus(EVENING, input(dec1('01:05'), { live: l }))).toEqual({
      action: 'none',
      why: 'too_late',
    });
  });
});

describe('stepLastBus: §5.4 quiet hours and the daily cap', () => {
  const quiet = { startSecs: hm(0), endSecs: hm(7) };

  it('quiet hours from midnight hold it (logged, not delivered)', () => {
    const m = only(run(EVENING, '23:00', dec1('01:30'), { quietHours: quiet }));
    expect(m.held).toBe('quiet_hours');
  });

  it('unless the class itself ended inside quiet hours', () => {
    const m = only(
      run(endingAt('23:30'), '23:00', dec1('01:30'), {
        quietHours: { startSecs: hm(23, 15), endSecs: hm(7) },
      }),
    );
    expect(m.held).toBeNull();
    const late = only(
      run(endingAt('23:30'), '23:00', dec1('01:30'), {
        quietHours: { startSecs: hm(23, 45), endSecs: hm(7) },
      }),
    );
    expect(late.held).toBe('quiet_hours');
  });

  it('the 12th push of the day was the last: held as cap', () => {
    expect(only(run(EVENING, '23:00', dec1('01:30'), { sentToday: MAX_PER_DAY })).held).toBe('cap');
    expect(
      only(run(EVENING, '23:00', dec1('01:30'), { sentToday: MAX_PER_DAY - 1 })).held,
    ).toBeNull();
  });
});

describe('stepLastBus: daylight saving time is measured in real minutes', () => {
  // Real route 2 last bus moved onto the two 2026-27 changeover nights (instants shifted by
  // whole days, so wall times keep their real-world meaning only through the instants).
  const shift = (o: LastBusWatch, by: Temporal.Duration, readyAt: string): LastBusWatch => ({
    readyAt: Temporal.ZonedDateTime.from(`${readyAt}[America/Toronto]`).toInstant(),
    lastBus: {
      ...o.lastBus,
      legs: o.lastBus.legs.map((l) => ({
        ...l,
        departAt: l.departAt.add(by),
        arriveAt: l.arriveAt.add(by),
      })),
    },
  });

  it('fall back (2026-11-01): 0:30 EDT to a 1:30 EST leave-by is 120 real minutes: late', () => {
    // The bus moved to 1:34 EST (leave-by 1:30 EST = 06:30Z); the class ends 0:30 EDT = 04:30Z.
    const by = Temporal.Instant.from('2026-11-01T01:34-05:00').since(LAST_DEPARTS);
    const plan = shift(EVENING, by, '2026-11-01T00:30-04:00');
    // Wall clock says 60 min; real time is 120.
    expect(lateEnough(plan)).toBe('late');
    const later = shift(EVENING, by, '2026-11-01T00:29-04:00');
    expect(lateEnough(later)).toBe('not_late');
  });

  it('spring forward (2027-03-14): 1:00 EST to 3:40 EDT leave-by is 100 real minutes: late', () => {
    const by = Temporal.Instant.from('2027-03-14T03:44-04:00').since(LAST_DEPARTS);
    // Leave-by 3:40 EDT = 07:40Z; the class ends 1:00 EST = 06:00Z.
    const plan = shift(EVENING, by, '2027-03-14T01:00-05:00');
    expect(lateEnough(plan)).toBe('late');
    // Due 15 min before 3:40 EDT, i.e. 3:25 EDT = 7:25Z.
    expect(
      stepLastBus(plan, { ...input('0:00'), now: Temporal.Instant.from('2027-03-14T07:24:30Z') }),
    ).toEqual({ action: 'wait' });
    expect(
      stepLastBus(plan, { ...input('0:00'), now: Temporal.Instant.from('2027-03-14T07:25Z') })
        .action,
    ).toBe('send');
  });
});
