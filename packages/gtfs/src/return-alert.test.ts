import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AcademicCalendar, ScheduleItem } from './day.ts';
import { NO_LIVE, type LiveIndex, type LiveStop } from './live.ts';
import type { Forecast } from './monitor.ts';
import { alternativeFinder, planDay, type ReturnPlan } from './plan.ts';
import {
  INITIAL_RETURN_STATE,
  stepReturn,
  type ReturnInput,
  type ReturnMessage,
  type ReturnState,
  type ReturnWatch,
} from './return-alert.ts';
import { parseStaticZip } from './static.ts';
import { indexFeed, timetableOn } from './timetable.ts';

// Return plans come from the real LTC schedule in force from 2026-11-29 (fixture
// ltc/2026-11-25), the same case as plan.test.ts. Expected buses read from the raw
// stop_times.txt (service 2, Monday 2026-11-30), NATSCI (walk 3) → DUNDADE1 (24 m from the home
// stop DUNDADE2, walk 4), route 2 eastbound, NATSCI is seq 1, DUNDADE1 seq 24:
//   2314138 11:13 → 11:37   (before an 11:20 class end)
//   2314174 11:28 → 11:54   leave_at = 11:28 − 3 − 1 = 11:24
//   2314139 11:40 → 12:06
//   2314175 11:55 → 12:21
//   2314140 12:10 → 12:36   (4th: only reachable through the finder)
//   ...
//   2314163 24:37 → 24:54   (0:37 on 2026-12-01)
//   2314199 25:08 → 25:30   (1:08 on 2026-12-01; tonight's last bus)
// Live predictions are hand-made LiveStop values in the shape indexLive returns (live.test.ts).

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
const HOMES = [{ stopId: 'DUNDADE2', walkMin: 4 }];
const CAMPUS = [{ stopId: 'NATSCI', walkMin: 3 }];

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
    homes: HOMES,
    campusStops: new Map([['NS', CAMPUS]]),
    buildings: new Map(),
    settings: { arriveBufferMin: 10, homeGapMin: 180 },
  });
  const c = day.commutes[1];
  if (c?.kind !== 'return' || c.status !== 'PLANNED') throw new Error('expected a return plan');
  return c;
}

/** Local wall time "YYYY-MM-DDTHH:MM[:SS]" or "H:MM[:SS]" on 2026-11-30 → instant. */
const at = (t: string) =>
  Temporal.PlainDateTime.from(t.includes('T') ? t : `2026-11-30T${t.padStart(5, '0')}`)
    .toZonedDateTime('America/Toronto')
    .toInstant();
const clock = (i: Temporal.Instant) =>
  i.toZonedDateTimeISO('America/Toronto').toPlainDateTime().toString().replace('2026-11-30T', '');

/** Class 10:30–11:20 on Monday: digest due at 11:10. */
const PLAN = returnPlan(hm(10, 30), hm(11, 20));
/** Class 23:30–0:20 (ends after midnight, still Monday's service day). */
const LATE = returnPlan(hm(23, 30), hm(24, 20));

function live(entries: Record<string, LiveStop>): LiveIndex {
  return {
    at: (trip, date, seq) =>
      (date.equals(DAY) ? entries[`${trip}|${String(seq)}`] : undefined) ?? { kind: 'none' },
  };
}
const predicted = (dep: string, arr = dep): LiveStop => ({
  kind: 'predicted',
  departAt: at(dep),
  departScheduledAt: null,
  arriveAt: at(arr),
});

const input = (now: string, over: Partial<ReturnInput> = {}): ReturnInput => ({
  now: at(now),
  live: NO_LIVE,
  quietHours: null,
  sentToday: 0,
  ...over,
});

/** Tick every 30 s from `from` to `to` inclusive, like the poller. */
function run(
  plan: ReturnWatch,
  from: string,
  to: string,
  over: Partial<ReturnInput> = {},
  state: ReturnState = INITIAL_RETURN_STATE,
) {
  const sent: { at: string; m: ReturnMessage }[] = [];
  for (
    let now = at(from);
    Temporal.Instant.compare(now, at(to)) <= 0;
    now = now.add({ seconds: 30 })
  ) {
    const r = stepReturn(state, plan, { ...input('0:00', over), now });
    state = r.state;
    if (r.message) sent.push({ at: clock(now), m: r.message });
  }
  return { sent, state };
}
const trips = (fs: readonly Forecast[]) => fs.map((f) => f.option.legs[0]?.tripId);
function only(sent: { m: ReturnMessage }[]): ReturnMessage {
  expect(sent).toHaveLength(1);
  const m = sent[0]?.m;
  if (!m) throw new Error('no message');
  return m;
}

describe('the plans used here', () => {
  it('are the real route 2 returns read from stop_times.txt', () => {
    expect(clock(PLAN.readyAt)).toBe('11:20:00');
    expect(PLAN.next.map((o) => o.legs[0]?.tripId)).toEqual(['2314174', '2314139', '2314175']);
    expect(PLAN.lastBus.legs[0]?.tripId).toBe('2314199');
    expect(clock(LATE.readyAt)).toBe('2026-12-01T00:20:00');
    expect(LATE.next.map((o) => o.legs[0]?.tripId)).toEqual(['2314163', '2314199']);
  });
});

describe('stepReturn: one digest before the class ends', () => {
  const r = run(PLAN, '10:00', '12:00');

  it('sends exactly once, at the first tick 10 min before the class ends', () => {
    expect(r.sent.map((s) => s.at)).toEqual(['11:10:00']);
    expect(r.state.phase).toBe('DONE');
  });

  it('lists the next three buses home and tonight’s last bus, scheduled-only labelled', () => {
    const m = only(r.sent);
    expect(m).toMatchObject({ kind: 'return', sequence: 0, urgent: false, held: null });
    expect(trips(m.options)).toEqual(['2314174', '2314139', '2314175']);
    expect(m.options.map((f) => clock(f.departAt))).toEqual(['11:28:00', '11:40:00', '11:55:00']);
    // §5.5: no live data, so none of them may claim to be live.
    expect(m.options.every((f) => !f.live)).toBe(true);
    expect(m.lastBus.trip.option.legs[0]?.tripId).toBe('2314199');
    expect(clock(m.lastBus.trip.departAt)).toBe('2026-12-01T01:08:00');
    expect(m.lastBus).toMatchObject({ ok: true, soon: false });
    expect(m.lastBus.trip.live).toBe(false);
  });

  it('says nothing at 11:09:30', () => {
    expect(stepReturn(INITIAL_RETURN_STATE, PLAN, input('11:09:30')).message).toBeNull();
  });

  it('says nothing more after a restart once it has been sent', () => {
    const again = run(PLAN, '11:10', '11:30', {}, { phase: 'DONE' });
    expect(again.sent).toEqual([]);
    expect(again.state.phase).toBe('DONE');
  });

  it('a duplicate tick at the same instant sends nothing the second time', () => {
    const first = stepReturn(INITIAL_RETURN_STATE, PLAN, input('11:10'));
    expect(first.message).not.toBeNull();
    expect(stepReturn(first.state, PLAN, input('11:10')).message).toBeNull();
  });
});

describe('stepReturn: first seen late (server down)', () => {
  it('still sends within 5 min after the class ends', () => {
    const r = stepReturn(INITIAL_RETURN_STATE, PLAN, input('11:25'));
    // 11:28 bus: leave_at 11:24, one minute's margin, so still listed.
    expect(trips(r.message?.options ?? [])).toEqual(['2314174', '2314139', '2314175']);
  });

  it('after that, expires without a late digest', () => {
    const r = stepReturn(INITIAL_RETURN_STATE, PLAN, input('11:25:30'));
    expect(r).toEqual({ state: { phase: 'EXPIRED' }, message: null });
    expect(stepReturn(r.state, PLAN, input('11:26')).message).toBeNull();
  });

  it('drops a bus the student can no longer walk to', () => {
    // Sent at 11:25 (within grace) with the 11:28 predicted 1 min early: leave_at 11:23.
    const m = stepReturn(
      INITIAL_RETURN_STATE,
      PLAN,
      input('11:25', { live: live({ '2314174|1': predicted('11:27') }) }),
    ).message;
    expect(trips(m?.options ?? [])).toEqual(['2314139', '2314175']);
  });
});

describe('stepReturn: live data', () => {
  it('uses live times, re-sorted by arrival home', () => {
    // 2314174 running 17 min late: 11:45 → 12:11 (door 12:15), after 2314139's 12:10.
    const m = only(
      run(PLAN, '11:00', '11:20', {
        live: live({ '2314174|1': predicted('11:45'), '2314174|24': predicted('12:11') }),
      }).sent,
    );
    expect(trips(m.options)).toEqual(['2314139', '2314174', '2314175']);
    const late = m.options[1];
    expect(late?.live).toBe(true);
    expect(late?.delaySecs).toBe(17 * 60);
    expect(m.options[0]?.live).toBe(false);
  });

  it('orders by arrival home, not by departure', () => {
    // 2314174 leaves 11:45 (late) but is predicted home 12:05 (door 12:09); 2314139 leaves
    // 11:40 with no live data, home 12:06 (door 12:10). Arriving first wins.
    const m = only(
      run(PLAN, '11:00', '11:20', {
        live: live({ '2314174|1': predicted('11:45'), '2314174|24': predicted('12:05') }),
      }).sent,
    );
    expect(trips(m.options)).toEqual(['2314174', '2314139', '2314175']);
  });

  it('drops a bus leaving too early for a student still in class', () => {
    // 2314174 predicted at 11:21: leave_at 11:17, three minutes before the class ends.
    const m = only(
      run(PLAN, '11:00', '11:20', { live: live({ '2314174|1': predicted('11:21') }) }).sent,
    );
    expect(trips(m.options)).toEqual(['2314139', '2314175']);
  });

  it.each<[string, LiveStop]>([
    ['cancelled', { kind: 'canceled' }],
    ['skipped', { kind: 'skipped' }],
    ['passed', { kind: 'passed' }],
  ])('drops a %s bus and keeps the other planned ones', (_, stop) => {
    const m = only(run(PLAN, '11:00', '11:20', { live: live({ '2314139|1': stop }) }).sent);
    expect(trips(m.options)).toEqual(['2314174', '2314175']);
  });

  it('drops a bus whose stop near home is skipped', () => {
    const m = only(
      run(PLAN, '11:00', '11:20', { live: live({ '2314174|24': { kind: 'skipped' } }) }).sent,
    );
    expect(trips(m.options)).toEqual(['2314139', '2314175']);
  });

  it('tops up from the schedule when the finder is given, skipping broken buses', () => {
    // 2314174 and 2314140 cancelled: the next scheduled after 2314175 is 2314176 at 12:25.
    const findAlternative = alternativeFinder(tt, CAMPUS, [{ stopId: 'DUNDADE1', walkMin: 4 }]);
    const m = only(
      run(PLAN, '11:00', '11:20', {
        live: live({ '2314174|1': { kind: 'canceled' }, '2314140|1': { kind: 'canceled' } }),
        findAlternative,
      }).sent,
    );
    expect(trips(m.options)).toEqual(['2314139', '2314175', '2314176']);
  });
});

describe('stepReturn: tonight’s last bus', () => {
  it('flags a last bus within the hour and handles after-midnight times', () => {
    // Class ends 0:20 (2026-12-01). Last bus 2314199 at 1:08, 48 min later.
    const r = run(LATE, '2026-12-01T00:00', '2026-12-01T00:30');
    const m = only(r.sent);
    expect(r.sent[0]?.at).toBe('2026-12-01T00:10:00');
    expect(trips(m.options)).toEqual(['2314163', '2314199']);
    expect(clock(m.options[0]?.departAt ?? at('0:00'))).toBe('2026-12-01T00:37:00');
    expect(m.lastBus).toMatchObject({ ok: true, soon: true });
    expect(clock(m.lastBus.trip.leaveAt)).toBe('2026-12-01T01:04:00');
  });

  it('when nothing is left, still says so once', () => {
    const gone = live({ '2314163|1': { kind: 'canceled' }, '2314199|1': { kind: 'canceled' } });
    const r = run(LATE, '2026-12-01T00:00', '2026-12-01T00:30', { live: gone });
    const m = only(r.sent);
    expect(m.options).toEqual([]);
    expect(m.lastBus.ok).toBe(false);
    expect(m.lastBus.soon).toBe(false);
    expect(m.lastBus.trip.broken?.reason).toBe('canceled');
    expect(m.held).toBeNull();
  });

  it('a last bus that has already left is not ok', () => {
    const m = stepReturn(
      INITIAL_RETURN_STATE,
      LATE,
      input('2026-12-01T00:10', { live: live({ '2314199|1': { kind: 'passed' } }) }),
    ).message;
    expect(m?.lastBus.ok).toBe(false);
    expect(m?.lastBus.trip.broken?.reason).toBe('passed');
    expect(trips(m?.options ?? [])).toEqual(['2314163']);
  });
});

describe('stepReturn: quiet hours and the daily cap (§5.4)', () => {
  it('holds (does not drop) the digest when quiet hours cover the send but not the class end', () => {
    const r = run(PLAN, '11:00', '11:30', {
      quietHours: { startSecs: hm(11, 5), endSecs: hm(11, 15) },
    });
    expect(only(r.sent).held).toBe('quiet_hours');
    expect(r.state.phase).toBe('DONE');
  });

  it('sends when the class itself ends inside quiet hours', () => {
    const r = run(PLAN, '11:00', '11:30', { quietHours: { startSecs: hm(11), endSecs: hm(12) } });
    expect(only(r.sent).held).toBeNull();
  });

  it('holds at 12 pushes today, sends at 11', () => {
    expect(only(run(PLAN, '11:00', '11:30', { sentToday: 12 }).sent).held).toBe('cap');
    expect(only(run(PLAN, '11:00', '11:30', { sentToday: 11 }).sent).held).toBeNull();
  });
});
