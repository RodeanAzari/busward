import { readFileSync } from 'node:fs';
import { serviceTimeToInstant } from '@busward/shared';
import { describe, expect, it } from 'vitest';
import type { AcademicCalendar, ScheduleItem } from './day.ts';
import {
  localTimeToPlanSecs,
  alternativeFinder,
  planDay as planDayOn,
  type Commute,
  type PlanDayInput,
  type PlannedOption,
} from './plan.ts';
import { parseStaticZip } from './static.ts';
import { indexFeed, timetableOn } from './timetable.ts';

// BUILD_PLAN M4 "done when" cases on the real LTC schedule in force 2026-11-29 to 2027-02-06
// (fixture ltc/2026-11-25: routes 02, 04, 10, 17). Every expected bus below was read from
// the raw stop_times.txt rows quoted next to it, not from this code.

const date = (s: string) => Temporal.PlainDate.from(s);
const hm = (h: number, m = 0) => (h * 60 + m) * 60;
const local = (i: Temporal.Instant | undefined) =>
  i?.toZonedDateTimeISO('America/Toronto').toString();

const index = indexFeed(
  parseStaticZip(
    new Uint8Array(
      readFileSync(new URL('../../../data/fixtures/ltc/2026-11-25/static.zip', import.meta.url)),
    ),
  ),
);

// Stand-in calendar (real dates wait on founders, H6): one term covering the fixture.
const calendar: AcademicCalendar = {
  terms: [{ start: date('2026-11-29'), end: date('2027-02-06') }],
  closures: [{ start: date('2027-01-11'), end: date('2027-01-15'), reason: 'reading_week' }],
};
// Building→stop data is M2; Natural Science's own stop stands in for building "NS", and the
// building's position is taken as that stop's (NATSCI 43.010172, -81.273174).
const NS = { lat: 43.010172, lon: -81.273174 };

function item(
  id: string,
  weekday: number,
  start: number,
  end: number,
  kind: ScheduleItem['kind'] = 'class',
): ScheduleItem {
  return {
    id,
    buildingCode: 'NS',
    weekdays: [weekday],
    startSecs: start,
    endSecs: end,
    firstDate: date('2026-11-29'),
    lastDate: date('2027-02-06'),
    intervalWeeks: 1,
    exdates: [],
    kind,
  };
}

type DatedInput = PlanDayInput & { date: Temporal.PlainDate };
const planDay = (i: DatedInput) => planDayOn(timetableOn(index, i.date), i);

function input(day: string, items: ScheduleItem[], over: Partial<PlanDayInput> = {}): DatedInput {
  return {
    date: date(day),
    items,
    calendar,
    overrides: { skips: [], pausedUntil: null },
    homes: [{ stopId: 'DUNDADE2', walkMin: 4 }],
    campusStops: new Map([['NS', [{ stopId: 'NATSCI', walkMin: 3 }]]]),
    buildings: new Map([['NS', NS]]),
    settings: { arriveBufferMin: 10, homeGapMin: 180 },
    ...over,
  };
}

const trips = (o: PlannedOption | null | undefined) =>
  o?.legs.map((l) => l.tripId).join('+') ?? null;
function outbound(c: Commute | undefined) {
  if (c?.kind !== 'outbound' || c.status !== 'PLANNED')
    throw new Error(`not a planned outbound: ${JSON.stringify(c?.status)}`);
  return c;
}
function homeward(c: Commute | undefined) {
  if (c?.kind !== 'return' || c.status !== 'PLANNED')
    throw new Error(`not a planned return: ${JSON.stringify(c?.status)}`);
  return c;
}

describe('planDay: direct trip (Monday 2026-11-30, class 9:30, buffer 10 → target 9:20)', () => {
  // DUNDADE2 (walk 4) → NATSCI (walk 3), route 2 westbound:
  //   2394463, 8:33:00,DUNDADE2,37 → 9:00:00,NATSCI,59   door 9:03
  //   2314240, 8:38:00,DUNDADE2,37 → 9:04:00,NATSCI,59   door 9:07  ← latest arriving by 9:20
  //   2314205, 8:52:00,DUNDADE2,31 → 9:19:00,NATSCI,53   door 9:22  (too late)
  const plan = planDay(input('2026-11-30', [item('lec', 1, hm(9, 30), hm(10, 20))]));
  const out = outbound(plan.commutes[0]);

  it('picks the latest bus that arrives by the target', () => {
    expect(trips(out.primary)).toBe('2314240');
    expect(local(out.targetAt)).toBe('2026-11-30T09:20:00-05:00[America/Toronto]');
  });

  it('gives instants computed with serviceTimeToInstant', () => {
    const leg = out.primary.legs[0];
    expect(local(leg?.departAt)).toBe('2026-11-30T08:38:00-05:00[America/Toronto]');
    expect(local(leg?.arriveAt)).toBe('2026-11-30T09:04:00-05:00[America/Toronto]');
    expect(leg?.departAt.equals(serviceTimeToInstant(date('2026-11-30'), hm(8, 38)))).toBe(true);
    expect(local(out.primary.leaveAt)).toBe('2026-11-30T08:34:00-05:00[America/Toronto]');
    expect(local(out.primary.doorArrivalAt)).toBe('2026-11-30T09:07:00-05:00[America/Toronto]');
  });

  it('names the next bus as backup, and the one before as safe', () => {
    expect(trips(out.backup?.option)).toBe('2314205'); // door 9:22, before the 9:30 start
    expect(out.backup?.minutesLate).toBe(0);
    expect(trips(out.safe)).toBe('2394463');
  });

  it('gives no walk hint when walking is far slower (about 4.6 km)', () => {
    expect(out.walkInstead).toBeNull();
  });
});

describe('planDay: one transfer (home on route 4, class 10:30 → target 10:20)', () => {
  // EDENVERU (walk 5), route 4 northbound to RICHQUEE, walk 56 m to QUEERIC1, route 2 to NATSCI:
  //   2314905  9:05:19 EDENVERU → 9:22:00 RICHQUEE; 2314206  9:30:00 QUEERIC1 → 9:49 NATSCI (door 9:52)
  //   2314904  9:20:25 EDENVERU → 9:37:00 RICHQUEE; 2314242  9:45:00 QUEERIC1 → 10:04 NATSCI (door 10:07)
  //   2314903  9:35:21 EDENVERU → 9:52:00 RICHQUEE; 2314207 10:00:00 QUEERIC1 → 10:19 NATSCI (door 10:22)
  const plan = planDay(
    input('2026-11-30', [item('lec', 1, hm(10, 30), hm(11, 20))], {
      homes: [{ stopId: 'EDENVERU', walkMin: 5 }],
    }),
  );
  const out = outbound(plan.commutes[0]);

  it('plans the transfer with both legs', () => {
    expect(trips(out.primary)).toBe('2314904+2314242');
    expect(out.primary.kind).toBe('transfer');
    expect(out.primary.legs.map((l) => [l.fromStopId, l.toStopId])).toEqual([
      ['EDENVERU', 'RICHQUEE'],
      ['QUEERIC1', 'NATSCI'],
    ]);
    expect(local(out.primary.leaveAt)).toBe('2026-11-30T09:15:25-05:00[America/Toronto]');
  });

  it('has a backup and a safe option on other buses', () => {
    expect(trips(out.backup?.option)).toBe('2314903+2314207');
    expect(out.backup?.minutesLate).toBe(0);
    expect(trips(out.safe)).toBe('2314905+2314206');
  });
});

describe('planDay: campus blocks', () => {
  it('back-to-back classes give one commute there and one home after the last', () => {
    // Return after 11:20 from NATSCI (walk 3, so buses from 11:23) to DUNDADE1, the eastbound
    // stop 24 m from the home stop DUNDADE2:
    //   2314174,11:28:00,NATSCI,1 → 11:54:00,DUNDADE1,24
    //   2314139,11:40:00,NATSCI,1 → 12:06:00,DUNDADE1,24
    //   2314175,11:55:00,NATSCI,1 → 12:21:00,DUNDADE1,24
    //   (2314138 leaves at 11:13, before the class ends.)
    // Last bus of the night: 2314199,25:08:00,NATSCI,1 → 25:30:00,DUNDADE1,24
    const plan = planDay(
      input('2026-11-30', [
        item('a', 1, hm(9, 30), hm(10, 20)),
        item('b', 1, hm(10, 30), hm(11, 20)),
      ]),
    );
    expect(plan.commutes.map((c) => [c.kind, c.itemId])).toEqual([
      ['outbound', 'a'],
      ['return', 'b'],
    ]);
    const back = homeward(plan.commutes[1]);
    expect(back.next.map((o) => trips(o))).toEqual(['2314174', '2314139', '2314175']);
    expect(back.next[0]?.to.stopId).toBe('DUNDADE1');
    expect(back.next[0]?.to.walkMin).toBe(4);
    expect(trips(back.lastBus)).toBe('2314199');
    expect(local(back.lastBus.legs[0]?.departAt)).toBe(
      '2026-12-01T01:08:00-05:00[America/Toronto]',
    );
  });

  it('a three-hour gap gives two commutes each way', () => {
    // Second class 13:20 → target 13:10:
    //   2314248,12:37:00,DUNDADE2,37 → 13:04:00,NATSCI,59 (door 13:07)
    //   2314213,12:52:00,DUNDADE2,31 → 13:19:00,NATSCI,53 (too late)
    const plan = planDay(
      input('2026-11-30', [
        item('a', 1, hm(9, 30), hm(10, 20)),
        item('b', 1, hm(13, 20), hm(14, 10)),
      ]),
    );
    expect(plan.commutes.map((c) => [c.kind, c.itemId])).toEqual([
      ['outbound', 'a'],
      ['return', 'a'],
      ['outbound', 'b'],
      ['return', 'b'],
    ]);
    expect(trips(outbound(plan.commutes[2]).primary)).toBe('2314248');
  });
});

describe('planDay: holidays, reading week, skips', () => {
  it('uses holiday service on Christmas Day', () => {
    // Friday 2026-12-25 runs only service 6 (calendar_dates: 6 added, 2 removed):
    //   2324086, 8:54:00,DUNDADE2,37 → 9:14:00,NATSCI,59 (door 9:17)
    //   2324088, 9:25:00,DUNDADE2,31 → 9:45:00,NATSCI,53 (too late)
    // On a normal weekday the same class takes 2314240 at 8:38.
    const plan = planDay(input('2026-12-25', [item('lec', 5, hm(9, 30), hm(10, 20))]));
    expect(trips(outbound(plan.commutes[0]).primary)).toBe('2324086');
  });

  it('plans nothing in reading week or on a skipped day', () => {
    const lec = item('lec', 1, hm(9, 30), hm(10, 20));
    expect(planDay(input('2027-01-11', [lec])).commutes).toEqual([]);
    const skipped = input('2026-11-30', [lec], {
      overrides: { skips: [{ date: date('2026-11-30'), itemId: null }], pausedUntil: null },
    });
    expect(planDay(skipped).commutes).toEqual([]);
  });
});

describe('planDay: no route, last bus, after midnight', () => {
  it('returns NO_ROUTE (not an exception) when no bus can get there', () => {
    // SOUTERNE is never a boarding stop (pickup_type 1 on every call). (The trip home can
    // still end at NIXOSDAL, a route 4 stop 73 m away, so only the outbound is checked.)
    const plan = planDay(
      input('2026-11-30', [item('lec', 1, hm(9, 30), hm(10, 20))], {
        homes: [{ stopId: 'SOUTERNE', walkMin: 2 }],
      }),
    );
    const c = plan.commutes[0];
    expect(c).toMatchObject({ kind: 'outbound', status: 'NO_ROUTE', itemId: 'lec' });
    expect(c?.kind === 'outbound' && local(c.targetAt)).toBe(
      '2026-11-30T09:20:00-05:00[America/Toronto]',
    );
  });

  it('returns NO_ROUTE for a building with no known stops', () => {
    const lec = { ...item('lec', 1, hm(9, 30), hm(10, 20)), buildingCode: 'XYZ' };
    const plan = planDay(input('2026-11-30', [lec]));
    expect(plan.commutes.map((c) => c.status)).toEqual(['NO_ROUTE', 'NO_ROUTE']);
  });

  it('a class after the last bus has no outbound route', () => {
    // Tuesday 04:00 (target 03:50). Monday's last westbound arrival at NATSCI is
    //   2314272,25:27:00,NATSCI,53 (01:27, door 01:30): more than 90 min early.
    // Tuesday's own first trips arrive after 6:00.
    const plan = planDay(input('2026-12-01', [item('x', 2, hm(4), hm(5), 'custom')]));
    expect(plan.commutes[0]?.status).toBe('NO_ROUTE');
  });

  it("uses the previous service day's after-midnight trip, and finds no bus home after it", () => {
    // Tuesday 00:30–01:30 (target 00:20). Monday's service:
    //   2314270,23:54:00,DUNDADE2,37 → 24:08:00,NATSCI,59 (door 00:11)  ← primary
    //   2314235,24:17:00,DUNDADE2,31 → 24:31:00,NATSCI,53 (door 00:34, too late)
    // Home after 01:30: Monday's last eastbound, 2314199 at 25:08 (01:08), has gone; the next
    // bus is Tuesday morning, which is not "tonight".
    const plan = planDay(input('2026-12-01', [item('x', 2, hm(0, 30), hm(1, 30), 'custom')]));
    const out = outbound(plan.commutes[0]);
    expect(trips(out.primary)).toBe('2314270');
    const leg = out.primary.legs[0];
    expect(leg?.serviceDate.toString()).toBe('2026-11-30');
    expect(leg?.departGtfsSecs).toBe(hm(23, 54));
    expect(leg?.arriveGtfsSecs).toBe(hm(24, 8));
    expect(local(leg?.arriveAt)).toBe('2026-12-01T00:08:00-05:00[America/Toronto]');
    expect(plan.commutes[1]).toMatchObject({ kind: 'return', status: 'NO_ROUTE' });
  });

  it('lists buses home after midnight for a late class', () => {
    // Monday 22:30–23:50; from NATSCI at 23:53 or later to DUNDADE1:
    //   2314162,23:57:00 → 24:14:00 · 2314198,24:17:00 → 24:34:00 · 2314163,24:37:00 → 24:54:00
    //   last: 2314199,25:08:00 → 25:30:00
    const plan = planDay(input('2026-11-30', [item('late', 1, hm(22, 30), hm(23, 50))]));
    const back = homeward(plan.commutes[1]);
    expect(back.next.map((o) => trips(o))).toEqual(['2314162', '2314198', '2314163']);
    expect(trips(back.lastBus)).toBe('2314199');
    expect(local(back.readyAt)).toBe('2026-11-30T23:50:00-05:00[America/Toronto]');
    expect(local(back.next[0]?.doorArrivalAt)).toBe('2026-12-01T00:18:00-05:00[America/Toronto]');
  });
});

describe('planDay: walk-instead hint', () => {
  it('suggests walking when it is within 5 min of the bus door to door', () => {
    // Home stop ALUMHAL1 (walk 2), 481 m from Natural Science → 8 min walk (×1.3 ÷ 80).
    //   2314205, 9:13:57,ALUMHAL1,51 → 9:19:00,NATSCI,53. Leave 9:11:57, door 9:20:00 (8 min 3 s).
    //   Walking: 2 + 8 = 10 min ≤ 8 min 3 s + 5 min.
    const plan = planDay(
      input('2026-11-30', [item('lec', 1, hm(9, 30), hm(10, 20))], {
        homes: [{ stopId: 'ALUMHAL1', walkMin: 2 }],
        campusStops: new Map([['NS', [{ stopId: 'NATSCI', walkMin: 1 }]]]),
      }),
    );
    const out = outbound(plan.commutes[0]);
    expect(trips(out.primary)).toBe('2314205');
    expect(out.walkInstead).toEqual({ minutes: 10 });
  });

  it('gives no hint without the building position', () => {
    const plan = planDay(
      input('2026-11-30', [item('lec', 1, hm(9, 30), hm(10, 20))], {
        homes: [{ stopId: 'ALUMHAL1', walkMin: 2 }],
        buildings: new Map(),
      }),
    );
    expect(outbound(plan.commutes[0]).walkInstead).toBeNull();
  });
});

describe('localTimeToPlanSecs (wall clock → seconds after the service-day origin)', () => {
  it('is the wall-clock seconds on an ordinary day', () => {
    expect(localTimeToPlanSecs(date('2026-11-30'), hm(9, 30))).toBe(hm(9, 30));
  });

  it('keeps 9:00 at 9 h on both DST change days (origin is noon − 12 h)', () => {
    expect(localTimeToPlanSecs(date('2027-03-14'), hm(9))).toBe(hm(9));
    expect(localTimeToPlanSecs(date('2026-11-01'), hm(9))).toBe(hm(9));
  });

  it('counts 00:30 from the 23:00 origin on the spring-forward day', () => {
    // Origin 2027-03-13 23:00 EST; 00:30 EST is 1.5 h later.
    expect(localTimeToPlanSecs(date('2027-03-14'), hm(0, 30))).toBe(hm(1, 30));
  });

  it('runs past 24 h into the next day', () => {
    expect(localTimeToPlanSecs(date('2026-11-30'), hm(28))).toBe(hm(28));
  });
});

describe('alternativeFinder (re-plan from now, §5.3)', () => {
  // Monday DUNDADE2 (walk 4) → NATSCI (walk 3), route 2, read from raw stop_times.txt:
  //   2314240 dep 8:38 → 9:04;  2314205 dep 8:52 → 9:19;  2394465 dep 9:03 → 9:30
  const find = alternativeFinder(
    timetableOn(index, date('2026-11-30')),
    [{ stopId: 'DUNDADE2', walkMin: 4 }],
    [{ stopId: 'NATSCI', walkMin: 3 }],
  );
  const after = (hms: string) =>
    Temporal.PlainDateTime.from(`2026-11-30T${hms}`).toZonedDateTime('America/Toronto').toInstant();

  it('finds the earliest arrival among buses the student can still walk to', () => {
    // At 8:35 the 8:38 bus needs leaving by 8:34: gone. Next is the 8:52.
    const o = find(after('08:35'), new Set());
    expect(trips(o)).toBe('2314205');
    expect(local(o?.leaveAt)).toBe('2026-11-30T08:48:00-05:00[America/Toronto]');
  });

  it('can still use a bus whose leave time is exactly now', () => {
    expect(trips(find(after('08:34'), new Set()))).toBe('2314240');
  });

  it('skips excluded buses (cancelled, or the one just missed)', () => {
    const o = find(after('08:35'), new Set(['2314205']));
    expect(trips(o)).toBe('2394465');
    expect(local(o?.doorArrivalAt)).toBe('2026-11-30T09:33:00-05:00[America/Toronto]');
  });

  it('returns null when nothing is left tonight', () => {
    // Route 2 runs past midnight (e.g. 2314235), so "tonight" ends after 04:00 the next day.
    const next = Temporal.PlainDateTime.from('2026-12-01T04:00')
      .toZonedDateTime('America/Toronto')
      .toInstant();
    expect(find(next, new Set())).toBeNull();
  });
});
