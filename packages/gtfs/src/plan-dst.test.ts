import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ScheduleItem } from './day.ts';
import { NO_LIVE } from './live.ts';
import { INITIAL_STATE, step, type MonitorState, type Watch } from './monitor.ts';
import { planDay } from './plan.ts';
import { parseStaticZip } from './static.ts';
import { indexFeed, timetableOn } from './timetable.ts';

// CLAUDE.md §4.2, §5.6: DST change days, from planning to the alerts' send times. No feed
// covers 2027-03-14 or 2027-11-07 yet (the schedule in force ends 2027-02-06) and no live
// capture can exist, so, as in timetable.test.ts, the real weekday service 2 (fixture
// ltc/2026-11-25) gets a calendar moved onto the DST weekend; its stop times are untouched.
// What this guards: every service time becomes an instant through the noon − 12 h origin, so
// the student is told the same wall-clock times as on any other day. Counting from midnight
// instead puts every time an hour off on both days.
//
// Class 9:30 (target 9:20), home DUNDADE2 walk 4, campus NATSCI walk 3, read from the raw
// stop_times.txt (the same bus as plan.test.ts on a weekday):
//   2314240, 8:38:00, 8:38:00,DUNDADE2,37  →  2314240, 9:04:00, 9:04:00,NATSCI,59 (door 9:07)
//   2314205, 8:52:00, 8:52:00,DUNDADE2,31  →  2314205, 9:19:00, 9:19:00,NATSCI,53 (door 9:22)
// Primary 2314240; backup 2314205. With no live data (§5.3): leave_at = 8:38 − 4 − 1 = 8:33,
// heads-up 10 min before at 8:23, both at the local wall-clock time.

const feed = parseStaticZip(
  new Uint8Array(
    readFileSync(new URL('../../../data/fixtures/ltc/2026-11-25/static.zip', import.meta.url)),
  ),
);
const date = (s: string) => Temporal.PlainDate.from(s);
const hm = (h: number, m = 0) => (h * 60 + m) * 60;
const local = (i: Temporal.Instant | undefined) =>
  i?.toZonedDateTimeISO('America/Toronto').toString();

/** Service 2 running every day of the DST weekend (Saturday and Sunday), nothing else. */
function onWeekendOf(sunday: Temporal.PlainDate) {
  return indexFeed({
    ...feed,
    calendar: [
      {
        serviceId: '2',
        days: [true, true, true, true, true, true, true],
        start: sunday.subtract({ days: 1 }),
        end: sunday,
      },
    ],
    calendarDates: [],
  });
}

function planOn(sunday: Temporal.PlainDate) {
  const item: ScheduleItem = {
    id: 'c',
    buildingCode: 'NS',
    weekdays: [7],
    startSecs: hm(9, 30),
    endSecs: hm(10, 20),
    firstDate: sunday,
    lastDate: sunday,
    intervalWeeks: 1,
    exdates: [],
    kind: 'class',
  };
  const day = planDay(timetableOn(onWeekendOf(sunday), sunday), {
    items: [item],
    calendar: { terms: [{ start: sunday, end: sunday }], closures: [] },
    overrides: { skips: [], pausedUntil: null },
    homes: [{ stopId: 'DUNDADE2', walkMin: 4 }],
    campusStops: new Map([['NS', [{ stopId: 'NATSCI', walkMin: 3 }]]]),
    buildings: new Map(),
    settings: { arriveBufferMin: 10, homeGapMin: 180 },
  });
  const out = day.commutes[0];
  if (out?.kind !== 'outbound' || out.status !== 'PLANNED') throw new Error('expected a plan');
  return out;
}

/** Step every 30 s from `from` for 3 h with no live data; the instant of each message. */
function alerts(watch: Watch, from: Temporal.Instant) {
  let state: MonitorState = INITIAL_STATE;
  let w = watch;
  const sent: string[] = [];
  for (let now = from; sent.length < 5; now = now.add({ seconds: 30 })) {
    if (Temporal.Instant.compare(now, from.add({ hours: 3 })) > 0) break;
    const r = step(state, w, {
      now,
      live: NO_LIVE,
      headsUpMin: 10,
      quietHours: null,
      sentToday: 0,
    });
    if (r.message !== null) sent.push(`${r.message.kind} ${local(now) ?? ''}`);
    state = r.state;
    w = r.watch;
  }
  return sent;
}

describe.each([
  // Spring forward: 02:00 EST → 03:00 EDT; the service day's origin is 23:00 EST on Saturday.
  { name: 'spring forward', sunday: '2027-03-14', offset: '-04:00' },
  // Fall back: 02:00 EDT → 01:00 EST; the origin is 01:00 EDT on Sunday.
  { name: 'fall back', sunday: '2027-11-07', offset: '-05:00' },
])('a 9:30 class on the $name day ($sunday)', ({ sunday, offset }) => {
  const at = (hhmm: string) => `${sunday}T${hhmm}:00${offset}[America/Toronto]`;
  const out = planOn(date(sunday));

  it('plans the same buses at the same wall-clock times as on any other day', () => {
    expect(out.primary.legs.map((l) => [l.tripId, local(l.departAt), local(l.arriveAt)])).toEqual([
      ['2314240', at('08:38'), at('09:04')],
    ]);
    expect(local(out.primary.doorArrivalAt)).toBe(at('09:07'));
    expect(local(out.targetAt)).toBe(at('09:20'));
    expect(out.backup?.option.legs[0]?.tripId).toBe('2314205');
    expect(local(out.backup?.option.legs[0]?.departAt)).toBe(at('08:52'));
  });

  it('sends the heads-up at 8:23 and leave now at 8:33 local time, once each', () => {
    const watch: Watch = {
      primary: out.primary,
      backup: out.backup?.option ?? null,
      classStartAt: Temporal.ZonedDateTime.from(at('09:30')).toInstant(),
    };
    // From 07:00 local (after the change on both days), every 30 s.
    expect(alerts(watch, Temporal.ZonedDateTime.from(at('07:00')).toInstant())).toEqual([
      `heads_up ${at('08:23')}`,
      `leave_now ${at('08:33')}`,
    ]);
  });
});
