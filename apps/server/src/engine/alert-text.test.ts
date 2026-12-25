import { describe, expect, it } from 'vitest';
import type { Forecast, Message, Phase, WatchOption } from '@busward/gtfs/monitor';
import { alertText, clockTime, offersMissed, type AlertContext } from './alert-text.ts';

// The real route 2 plan used in monitor.test.ts (Monday 2026-11-30, class 9:30 in NS):
//   2314240 DUNDADE2 8:38 → NATSCI 9:04 (door 9:07), walk 4;  backup 2314205 8:52 → 9:19 (door 9:22).
// Names as in the fixture's stops.txt / routes.txt.
const at = (hm: string) =>
  Temporal.PlainDateTime.from(`2026-11-30T${hm}`).toZonedDateTime('America/Toronto').toInstant();
const DAY = Temporal.PlainDate.from('2026-11-30');

function option(trip: string, dep: string, arr: string): WatchOption {
  return {
    legs: [
      {
        tripId: trip,
        routeId: '02',
        serviceDate: DAY,
        fromStopId: 'DUNDADE2',
        toStopId: 'NATSCI',
        fromSeq: 37,
        toSeq: 59,
        departAt: at(dep),
        arriveAt: at(arr),
      },
    ],
    from: { stopId: 'DUNDADE2', walkMin: 4 },
    to: { stopId: 'NATSCI', walkMin: 3 },
  };
}
function fc(trip: string, dep: string, arr: string, delayMin = 0, live = true): Forecast {
  const o = option(trip, dep, arr);
  const departAt = at(dep).add({ minutes: delayMin });
  return {
    option: o,
    departAt,
    leaveAt: departAt.subtract({ minutes: 5 }),
    doorArrivalAt: at(arr).add({ minutes: delayMin + 3 }),
    delaySecs: delayMin * 60,
    live,
    broken: null,
  };
}
const PRIMARY = fc('2314240', '08:38', '09:04');
const BACKUP = fc('2314205', '08:52', '09:19');

const msg = (m: Partial<Message>): Message => ({
  kind: 'heads_up',
  sequence: 0,
  urgent: false,
  reason: null,
  trip: PRIMARY,
  backup: BACKUP,
  held: null,
  previous: null,
  previousAt: null,
  leaveSent: false,
  ...m,
});
const ctx = (now: string): AlertContext => ({
  names: {
    route: (id) => id.replace(/^0+(?=\d)/, ''),
    stop: (id) => ({ DUNDADE2: 'Dundas at Adelaide WB', NATSCI: 'Natural Science' })[id] ?? id,
  },
  building: 'NS',
  classStartAt: at('09:30'),
  now: at(now),
});

describe('alertText (CLAUDE.md §5.3 examples)', () => {
  it('heads-up: leave in, bus, stop, live status, arrival', () => {
    expect(alertText(msg({}), ctx('08:23'))).toEqual({
      title: 'Leave in 10 min',
      body: 'Route 2 at 8:38 from Dundas at Adelaide WB · on time · arrive NS 9:07',
    });
  });

  it('leave now: minutes to the bus and the backup with how late it would be', () => {
    expect(alertText(msg({ kind: 'leave_now', urgent: true }), ctx('08:33'))).toEqual({
      title: 'Leave now',
      body: 'Route 2 in 5 min from Dundas at Adelaide WB · backup 8:52 (on time)',
    });
  });

  it('heads-up with a weather buffer says why it is earlier (P2-5), lock-screen safe', () => {
    const snow = { precip: 'snow', homeMin: 1, campusMin: 1 } as const;
    expect(alertText(msg({}), { ...ctx('08:23'), weather: snow }).body).toBe(
      'Route 2 at 8:38 from Dundas at Adelaide WB · on time · arrive NS 9:07 · +2 min walking for snow',
    );
    const ice = { precip: 'freezing', homeMin: 2, campusMin: 0 } as const;
    expect(alertText(msg({}), { ...ctx('08:23'), weather: ice }).body).toMatch(
      / · \+2 min walking for freezing rain$/,
    );
    // Later alerts do not repeat it (the buffer is fixed from the heads-up on).
    const leave = alertText(msg({ kind: 'leave_now', urgent: true }), {
      ...ctx('08:33'),
      weather: snow,
    });
    expect(leave.body).not.toContain('walking for');
    // None without a buffer.
    expect(alertText(msg({}), { ...ctx('08:23'), weather: null }).body).not.toContain('walking');
  });

  it('says a backup that arrives after the class start is late', () => {
    const late = fc('2394465', '09:03', '09:30');
    expect(alertText(msg({ kind: 'leave_now', backup: late }), ctx('08:33')).body).toContain(
      'backup 9:03 (3 min late)',
    );
  });

  it('labels scheduled times (§5.5): never presented as live', () => {
    const sched = fc('2314240', '08:38', '09:04', 0, false);
    expect(alertText(msg({ trip: sched }), ctx('08:23')).body).toContain(
      'scheduled time, no live data',
    );
    expect(alertText(msg({ trip: sched }), ctx('08:23')).body).not.toContain('on time ·');
    expect(alertText(msg({ kind: 'leave_now', trip: sched }), ctx('08:33')).body).toContain(
      'scheduled time, no live data',
    );
  });

  it('a late bus: update with the new leave time and lateness', () => {
    const late = fc('2314240', '08:38', '09:04', 8);
    expect(alertText(msg({ kind: 'update', reason: 'moved', trip: late }), ctx('08:30'))).toEqual({
      title: 'Leave at 8:41 · 8 min late',
      body: 'Route 2 at 8:46 from Dundas at Adelaide WB · arrive NS 9:15 · backup 8:52 (on time)',
    });
  });

  it('an early bus says early', () => {
    const early = fc('2314240', '08:38', '09:04', -4);
    expect(
      alertText(msg({ kind: 'update', reason: 'moved', trip: early }), ctx('08:24')).title,
    ).toContain('4 min early');
  });

  it('a cancelled bus names the old bus and the new one', () => {
    expect(
      alertText(
        msg({ kind: 'update', reason: 'canceled', trip: BACKUP, backup: null, previous: PRIMARY }),
        ctx('08:25'),
      ),
    ).toEqual({
      title: 'Route 2 at 8:38 is cancelled · Leave at 8:47',
      body: 'Take Route 2 at 8:52 from Dundas at Adelaide WB instead · on time · arrive NS 9:22 (on time)',
    });
  });

  it('an urgent switch says leave now', () => {
    expect(
      alertText(
        msg({ kind: 'update', reason: 'missed', urgent: true, trip: BACKUP, previous: PRIMARY }),
        ctx('08:47'),
      ).title,
    ).toBe('Next bus · Leave now');
  });

  it('no route: says so and why, and points to the app', () => {
    expect(
      alertText(
        msg({ kind: 'no_route', reason: 'canceled', trip: null, backup: null, previous: PRIMARY }),
        ctx('08:25'),
      ),
    ).toEqual({
      title: 'No bus gets you there on time',
      body: 'Route 2 at 8:38: cancelled. Open the app for options.',
    });
  });

  it('says how late any arrival after class start is (founder answer to Q33)', () => {
    // 2314240 running 30 min late: door 9:37, 7 min after the 9:30 start.
    const late = fc('2314240', '08:38', '09:04', 30);
    expect(alertText(msg({ trip: late }), ctx('08:53')).body).toBe(
      'Route 2 at 9:08 from Dundas at Adelaide WB · 30 min late · arrive NS 9:37 (7 min late)',
    );
    expect(
      alertText(msg({ kind: 'update', reason: 'moved', trip: late, backup: null }), ctx('08:53'))
        .body,
    ).toBe('Route 2 at 9:08 from Dundas at Adelaide WB · arrive NS 9:37 (7 min late)');
    // Leave now gives the arrival only when it is late (the in-time case is above).
    expect(
      alertText(msg({ kind: 'leave_now', urgent: true, trip: late, backup: null }), ctx('09:03'))
        .body,
    ).toBe('Route 2 in 5 min from Dundas at Adelaide WB · arrive NS 9:37 (7 min late)');
    // Exactly at the start is in time: nothing added.
    const onTheDot = fc('2314240', '08:38', '09:27');
    expect(alertText(msg({ trip: onTheDot }), ctx('08:23')).body).toMatch(/arrive NS 9:30$/);
  });

  it('after "leave now", a moved bus gets its new time, not a leave time already past (Q35)', () => {
    const late = fc('2314240', '08:38', '09:04', 8);
    expect(
      alertText(
        msg({ kind: 'update', reason: 'moved', trip: late, leaveSent: true }),
        ctx('08:36'),
      ),
    ).toEqual({
      title: 'Route 2 now at 8:46 · 8 min late',
      body: 'From Dundas at Adelaide WB · arrive NS 9:15 · backup 8:52 (on time)',
    });
  });

  it('names the replaced bus by the time last told, when given (Q36)', () => {
    const text = alertText(
      msg({
        kind: 'update',
        reason: 'skipped',
        trip: BACKUP,
        backup: null,
        previous: PRIMARY,
        previousAt: at('08:50'),
      }),
      ctx('08:40'),
    );
    expect(text.title).toBe("Route 2 at 8:50 won't stop where you need it · Leave at 8:47");
    expect(
      alertText(
        msg({
          kind: 'no_route',
          reason: 'canceled',
          trip: null,
          backup: null,
          previous: PRIMARY,
          previousAt: at('08:50'),
        }),
        ctx('08:40'),
      ).body,
    ).toBe('Route 2 at 8:50: cancelled. Open the app for options.');
  });

  it('a backup without live data says it is scheduled (§5.5; Q39)', () => {
    const sched = fc('2314205', '08:52', '09:19', 0, false);
    expect(alertText(msg({ kind: 'leave_now', backup: sched }), ctx('08:33')).body).toBe(
      'Route 2 in 5 min from Dundas at Adelaide WB · backup 8:52 scheduled (on time)',
    );
  });

  it('never includes anything but routes, stops, times and the building code', () => {
    const all = (['heads_up', 'leave_now', 'update', 'no_route'] as const).map((kind) =>
      JSON.stringify(alertText(msg({ kind, previous: PRIMARY }), ctx('08:30'))),
    );
    for (const text of all) expect(text).not.toMatch(/class|lecture|course/i);
  });
});

describe('clockTime', () => {
  it('is local 12-hour time', () => {
    expect(clockTime(at('08:05'))).toBe('8:05');
    expect(clockTime(at('12:30'))).toBe('12:30');
    expect(clockTime(at('00:15'))).toBe('12:15');
    expect(clockTime(at('18:40'))).toBe('6:40');
  });
  it('uses Toronto time on a DST day', () => {
    // 2027-03-14 07:30 EDT = 11:30Z.
    expect(clockTime(Temporal.Instant.from('2027-03-14T11:30:00Z'))).toBe('7:30');
  });
});

// §5.3 "I missed it": a button for the bus the student has been told to leave for now. An update
// at that stage takes the leave-now's place on the lock screen (same collapse key), so it must
// keep the button; anything earlier, or about a bus still to come, must not offer it.
describe('offersMissed', () => {
  const PHASES: readonly Phase[] = [
    'PLANNED',
    'MONITORING',
    'HEADS_UP_SENT',
    'REPLANNED',
    'LEAVE_SENT',
    'DONE',
    'EXPIRED',
  ];

  it('always on leave-now', () => {
    for (const after of PHASES) expect(offersMissed({ kind: 'leave_now' }, after)).toBe(true);
  });

  it('on an update only when it leaves the commute at the leave-now stage', () => {
    const on = PHASES.filter((after) => offersMissed({ kind: 'update' }, after));
    expect(on).toEqual(['LEAVE_SENT']);
  });

  it('never on a heads-up or a no-route', () => {
    for (const kind of ['heads_up', 'no_route'] as const) {
      for (const after of PHASES) expect(offersMissed({ kind }, after)).toBe(false);
    }
  });
});
