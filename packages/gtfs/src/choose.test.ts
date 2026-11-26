import { describe, expect, it } from 'vitest';
import { chooseOutbound, chooseReturn, MAX_EARLY_SECS } from './choose.ts';
import type { Leg, Option } from './search.ts';

// The rules come from CLAUDE.md §5.2 step 5; options are built by hand so each rule is
// tested on its own. Real-feed cases are in plan.test.ts.
const m = (h: number, min = 0) => (h * 60 + min) * 60;

function leg(tripId: string, depart: number, arrive: number): Leg {
  return {
    tripId,
    routeId: 'R' + tripId,
    serviceDate: Temporal.PlainDate.from('2026-11-30'),
    fromStopId: 'A',
    toStopId: 'B',
    fromSeq: 1,
    toSeq: 2,
    departGtfsSecs: depart,
    arriveGtfsSecs: arrive,
    departSecs: depart,
    arriveSecs: arrive,
  };
}
/** An option leaving home at `leave` and arriving at the door at `door` (walks of zero). */
function opt(trip: string, leave: number, door: number, secondTrip?: string): Option {
  const legs: readonly [Leg] | readonly [Leg, Leg] =
    secondTrip === undefined
      ? [leg(trip, leave, door)]
      : [leg(trip, leave, leave + 60), leg(secondTrip, leave + 600, door)];
  return {
    kind: secondTrip === undefined ? 'direct' : 'transfer',
    legs,
    from: { stopId: 'A', walkMin: 0 },
    to: { stopId: 'B', walkMin: 0 },
    leaveSecs: leave,
    doorArrivalSecs: door,
  };
}
const trips = (o: Option | null | undefined) => o?.legs.map((l) => l.tripId).join('+') ?? null;

const start = m(9, 30);
const target = m(9, 20);

describe('chooseOutbound: primary', () => {
  it('is the latest departure that arrives by the target', () => {
    const c = chooseOutbound(
      [opt('a', m(8, 30), m(9, 0)), opt('b', m(8, 40), m(9, 10)), opt('c', m(8, 50), m(9, 22))],
      target,
      start,
    );
    expect(trips(c?.primary)).toBe('b');
  });

  it('accepts a door arrival exactly at the target', () => {
    const c = chooseOutbound(
      [opt('a', m(8, 30), m(9, 0)), opt('b', m(8, 50), target)],
      target,
      start,
    );
    expect(trips(c?.primary)).toBe('b');
  });

  it('breaks a tie on leave time by the earlier arrival', () => {
    const c = chooseOutbound(
      [opt('slow', m(8, 40), m(9, 15)), opt('fast', m(8, 40), m(9, 5))],
      target,
      start,
    );
    expect(trips(c?.primary)).toBe('fast');
  });

  it(`ignores options arriving more than ${String(MAX_EARLY_SECS / 60)} min before the target`, () => {
    const tooEarly = opt('night', m(7, 0), target - MAX_EARLY_SECS - 1);
    const justInside = opt('early', m(7, 10), target - MAX_EARLY_SECS);
    expect(chooseOutbound([tooEarly], target, start)).toBeNull();
    expect(trips(chooseOutbound([tooEarly, justInside], target, start)?.primary)).toBe('early');
  });

  it('is null when nothing arrives in time', () => {
    expect(chooseOutbound([opt('late', m(9, 0), m(9, 25))], target, start)).toBeNull();
    expect(chooseOutbound([], target, start)).toBeNull();
  });
});

describe('chooseOutbound: direct over transfer', () => {
  const direct = opt('d', m(8, 30), m(9, 0));

  it('keeps the direct bus when the transfer leaves less than 10 min later', () => {
    const transfer = opt('t1', m(8, 39), m(9, 15), 't2');
    expect(trips(chooseOutbound([direct, transfer], target, start)?.primary)).toBe('d');
  });

  it('takes the transfer when it leaves 10 min or more later', () => {
    const transfer = opt('t1', m(8, 40), m(9, 15), 't2');
    expect(trips(chooseOutbound([direct, transfer], target, start)?.primary)).toBe('t1+t2');
  });

  it('takes a transfer when there is no direct option', () => {
    const transfer = opt('t1', m(8, 0), m(9, 15), 't2');
    expect(trips(chooseOutbound([transfer], target, start)?.primary)).toBe('t1+t2');
  });
});

describe('chooseOutbound: backup', () => {
  it('is the next later option, with minutes late against the class start (rounded up)', () => {
    const c = chooseOutbound(
      [
        opt('p', m(8, 40), m(9, 10)),
        opt('next', m(8, 55), m(9, 35) + 1), // 5 min 1 s after 9:30 → 6 min late
        opt('later', m(9, 5), m(9, 45)),
      ],
      target,
      start,
    );
    expect(trips(c?.backup?.option)).toBe('next');
    expect(c?.backup?.minutesLate).toBe(6);
  });

  it('is 0 min late when it still arrives before the class starts', () => {
    const c = chooseOutbound(
      [opt('p', m(8, 40), m(9, 10)), opt('n', m(8, 50), m(9, 25))],
      target,
      start,
    );
    expect(c?.backup?.minutesLate).toBe(0);
  });

  it('prefers the earliest arrival among later departures, not the next departure', () => {
    const c = chooseOutbound(
      [
        opt('p', m(8, 40), m(9, 10)),
        opt('slow', m(8, 45), m(9, 50)),
        opt('fast', m(8, 50), m(9, 30)),
      ],
      target,
      start,
    );
    expect(trips(c?.backup?.option)).toBe('fast');
  });

  it('never uses the bus the student just missed', () => {
    // The direct bus p wins (the transfer starting on p leaves only 5 min later). The p+q
    // transfer leaves later and arrives earliest of the rest, but starts on the bus the
    // student has just missed.
    const c = chooseOutbound(
      [
        opt('p', m(8, 40), m(9, 10)),
        opt('p', m(8, 45), m(9, 15), 'q'),
        opt('n', m(9, 0), m(9, 40)),
      ],
      target,
      start,
    );
    expect(trips(c?.primary)).toBe('p');
    expect(trips(c?.backup?.option)).toBe('n');
  });

  it('is null when nothing leaves later', () => {
    expect(chooseOutbound([opt('p', m(8, 40), m(9, 10))], target, start)?.backup).toBeNull();
  });

  it('on equal arrival prefers a direct bus, then the later departure', () => {
    const p = opt('p', m(8, 40), m(9, 10));
    const viaTransfer = opt('t1', m(8, 50), m(9, 35), 't2');
    const direct = opt('d', m(8, 45), m(9, 35));
    const directLater = opt('d2', m(8, 55), m(9, 35));
    expect(trips(chooseOutbound([p, viaTransfer, direct], target, start)?.backup?.option)).toBe(
      'd',
    );
    expect(trips(chooseOutbound([p, direct, viaTransfer], target, start)?.backup?.option)).toBe(
      'd',
    );
    expect(trips(chooseOutbound([p, direct, directLater], target, start)?.backup?.option)).toBe(
      'd2',
    );
  });
});

describe('chooseOutbound: safe', () => {
  it('is the latest earlier option that shares no bus with the primary', () => {
    const c = chooseOutbound(
      [
        opt('s', m(8, 10), m(8, 50)),
        opt('x', m(8, 20), m(9, 5), 'p'), // feeds into the primary's bus: not safer
        opt('p', m(8, 40), m(9, 10)),
      ],
      target,
      start,
    );
    expect(trips(c?.primary)).toBe('p');
    expect(trips(c?.safe)).toBe('s');
  });

  it('is null when there is no earlier option', () => {
    expect(chooseOutbound([opt('p', m(8, 40), m(9, 10))], target, start)?.safe).toBeNull();
  });
});

describe('chooseReturn', () => {
  const ready = m(14, 0);

  it('lists the next options by arrival home, one per bus, leaving no earlier than ready', () => {
    const c = chooseReturn(
      [
        opt('gone', m(13, 59), m(14, 30)),
        opt('a', m(14, 0), m(14, 40)),
        opt('a', m(14, 5), m(14, 45)), // same bus from another stop: keep the better one
        opt('b', m(14, 10), m(14, 35)),
        opt('c', m(14, 20), m(14, 50)),
        opt('d', m(14, 30), m(15, 0)),
      ],
      ready,
    );
    expect(c?.next.map((o) => trips(o))).toEqual(['b', 'a', 'c']);
    expect(c?.next[1]?.leaveSecs).toBe(m(14, 0));
  });

  it("names tonight's last bus: the latest departure that still gets home", () => {
    const c = chooseReturn(
      [
        opt('a', m(14, 0), m(14, 40)),
        opt('last', m(24, 37), m(24, 54)),
        opt('mid', m(20, 0), m(20, 30)),
      ],
      ready,
    );
    expect(trips(c?.lastBus)).toBe('last');
  });

  it('is null when every bus has gone', () => {
    expect(chooseReturn([opt('gone', m(13, 0), m(13, 30))], ready)).toBeNull();
  });
});
