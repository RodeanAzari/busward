import { describe, expect, it } from 'vitest';
import type { Forecast, WatchOption } from '@busward/gtfs/monitor';
import type { ReturnMessage } from '@busward/gtfs/return-alert';
import type { Names } from './alert-text.ts';
import { returnText, STRINGS } from './return-text.ts';

// The real route 2 trip home used in return-alert.test.ts (Monday 2026-11-30, class ends
// 11:20 in NS), from stop_times.txt: NATSCI (walk 3) → DUNDADE1 (walk 4)
//   2314174 11:28 → 11:54 · 2314139 11:40 → 12:06 · 2314175 11:55 → 12:21
//   last bus 2314199 25:08 → 25:30 (1:08 on 2026-12-01)
const at = (t: string) =>
  Temporal.PlainDateTime.from(t.includes('T') ? t : `2026-11-30T${t}`)
    .toZonedDateTime('America/Toronto')
    .toInstant();
const DAY = Temporal.PlainDate.from('2026-11-30');

function option(
  trip: string,
  dep: string,
  arr: string,
  route = '02',
  from = 'NATSCI',
): WatchOption {
  return {
    legs: [
      {
        tripId: trip,
        routeId: route,
        serviceDate: DAY,
        fromStopId: from,
        toStopId: 'DUNDADE1',
        fromSeq: 1,
        toSeq: 24,
        departAt: at(dep),
        arriveAt: at(arr),
      },
    ],
    from: { stopId: from, walkMin: 3 },
    to: { stopId: 'DUNDADE1', walkMin: 4 },
  };
}
function fc(
  o: WatchOption,
  {
    delayMin = 0,
    live = false,
    broken = null,
  }: Partial<Pick<Forecast, 'live' | 'broken'>> & {
    delayMin?: number;
  } = {},
): Forecast {
  const leg = o.legs[0];
  if (!leg) throw new Error('no leg');
  const departAt = leg.departAt.add({ minutes: delayMin });
  return {
    option: o,
    departAt,
    leaveAt: departAt.subtract({ minutes: 4 }),
    doorArrivalAt: leg.arriveAt.add({ minutes: delayMin + 4 }),
    delaySecs: delayMin * 60,
    live,
    broken,
  };
}

const A = option('2314174', '11:28', '11:54');
const B = option('2314139', '11:40', '12:06');
const C = option('2314175', '11:55', '12:21');
const LAST = option('2314199', '2026-12-01T01:08', '2026-12-01T01:30');

const msg = (m: Partial<ReturnMessage>): ReturnMessage => ({
  kind: 'return',
  sequence: 0,
  urgent: false,
  readyAt: at('11:20'),
  options: [fc(A, { live: true }), fc(B, { live: true }), fc(C, { live: true })],
  lastBus: { trip: fc(LAST), ok: true, soon: false },
  held: null,
  ...m,
});
const names: Names = {
  route: (id) => id.replace(/^0+(?=\d)/, ''),
  stop: (id) =>
    ({ NATSCI: 'Natural Science', ALUMHAL1: 'Alumni Hall EB', DUNDADE1: 'Dundas at Adelaide EB' })[
      id
    ] ?? id,
};

describe('returnText', () => {
  it('lists the first bus in full, then just the times, then tonight’s last bus', () => {
    expect(returnText(msg({}), names)).toEqual({
      title: 'Buses home after class',
      body: 'Route 2 at 11:28 from Natural Science (on time) · 11:40 · 11:55 · last bus 1:08 (scheduled)',
    });
  });

  it('labels every time without live data as scheduled (§5.5)', () => {
    const m = msg({ options: [fc(A), fc(B, { live: true }), fc(C)] });
    expect(returnText(m, names).body).toBe(
      'Route 2 at 11:28 from Natural Science (scheduled) · 11:40 · 11:55 (scheduled) · last bus 1:08 (scheduled)',
    );
  });

  it('shows lateness and earliness, and a live last bus without the label', () => {
    const m = msg({
      options: [
        fc(B, { live: true, delayMin: 2 }),
        fc(A, { live: true, delayMin: 17 }),
        fc(C, { live: true, delayMin: -1 }),
      ],
      lastBus: { trip: fc(LAST, { live: true }), ok: true, soon: false },
    });
    expect(returnText(m, names).body).toBe(
      'Route 2 at 11:42 from Natural Science (2 min late) · 11:45 (17 min late) · 11:54 (1 min early) · last bus 1:08',
    );
  });

  it('names the route and stop when a later bus differs from the first', () => {
    // Hypothetical route 6 from Alumni Hall, for the formatting only.
    const other = option('x', '11:50', '12:15', '06', 'ALUMHAL1');
    const m = msg({ options: [fc(A, { live: true }), fc(other, { live: true })] });
    expect(returnText(m, names).body).toBe(
      'Route 2 at 11:28 from Natural Science (on time) · Route 6 at 11:50 from Alumni Hall EB · last bus 1:08 (scheduled)',
    );
  });

  it('warns when the last bus is soon: leave by its leave time', () => {
    const m = msg({ lastBus: { trip: fc(LAST), ok: true, soon: true } });
    expect(returnText(m, names).body).toMatch(/· last bus 1:08 \(scheduled\) — leave by 1:04$/);
  });

  it('says when the last bus is cancelled but other buses still run', () => {
    const m = msg({
      lastBus: {
        trip: fc(LAST, { broken: { reason: 'canceled', leg: 0 } }),
        ok: false,
        soon: false,
      },
    });
    expect(returnText(m, names).body).toMatch(/· last bus 1:08 is cancelled$/);
  });

  it('with only the last bus left, says the earlier ones are gone', () => {
    const m = msg({ options: [], lastBus: { trip: fc(LAST), ok: true, soon: false } });
    expect(returnText(m, names)).toEqual({
      title: 'Buses home after class',
      body: 'No earlier bus you can still catch · last bus 1:08 (scheduled)',
    });
  });

  it('says honestly when no bus home is left', () => {
    const m = msg({
      options: [],
      lastBus: { trip: fc(LAST, { broken: { reason: 'passed', leg: 0 } }), ok: false, soon: false },
    });
    expect(returnText(m, names)).toEqual({
      title: 'No bus home after 11:20',
      body: 'Last bus already left. Open the app for options.',
    });
  });

  it('never contains a course name: only what the message carries', () => {
    // The message has no course field at all; the text is built from routes, stops and times.
    expect(Object.keys(msg({}))).not.toContain('label');
    expect(JSON.stringify(returnText(msg({}), names))).not.toMatch(/undefined|null/);
  });

  it('has a wording for every broken reason', () => {
    expect(STRINGS.lastBusBroken.skipped('1:08')).toBe(
      "last bus 1:08 won't stop where you need it",
    );
    expect(STRINGS.lastBusBroken.transfer('1:08')).toBe('last bus 1:08: transfer won’t connect');
  });
});
