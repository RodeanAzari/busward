import { describe, expect, it } from 'vitest';
import type { LastBusMessage } from '@busward/gtfs/last-bus';
import type { Forecast, WatchOption } from '@busward/gtfs/monitor';
import type { Names } from './alert-text.ts';
import { lastBusText } from './last-bus-text.ts';

// Tonight's real route 2 last bus home of last-bus.test.ts: trip 2314199 from NATSCI (walk 3)
// at 25:08 on Monday 2026-11-30's service day, i.e. 1:08 on 2026-12-01; leave-by 1:04.
const at = (t: string) =>
  Temporal.PlainDateTime.from(`2026-12-01T${t}`).toZonedDateTime('America/Toronto').toInstant();
const DAY = Temporal.PlainDate.from('2026-11-30');
const LAST: WatchOption = {
  legs: [
    {
      tripId: '2314199',
      routeId: '02',
      serviceDate: DAY,
      fromStopId: 'NATSCI',
      toStopId: 'DUNDADE1',
      fromSeq: 1,
      toSeq: 24,
      departAt: at('01:08'),
      arriveAt: at('01:30'),
    },
  ],
  from: { stopId: 'NATSCI', walkMin: 3 },
  to: { stopId: 'DUNDADE1', walkMin: 4 },
};
const names: Names = {
  route: (id) => id.replace(/^0+/, ''),
  stop: (id) => ({ NATSCI: 'Natural Science' })[id] ?? id,
};
function message(over: Partial<Forecast> = {}, ok = true): LastBusMessage {
  const delay = over.delaySecs ?? 0;
  return {
    kind: 'return',
    sequence: 1,
    ok,
    held: null,
    ttlSecs: 900,
    trip: {
      option: LAST,
      departAt: at('01:08').add({ seconds: delay }),
      leaveAt: at('01:04').add({ seconds: delay }),
      doorArrivalAt: at('01:34').add({ seconds: delay }),
      delaySecs: delay,
      live: false,
      broken: null,
      ...over,
    },
  };
}

describe('lastBusText', () => {
  it('scheduled: names route, time, stop and leave-by, labelled scheduled (§5.5)', () => {
    expect(lastBusText(message(), names)).toEqual({
      title: 'Last bus home',
      body: 'Still on campus? Route 2 at 1:08 from Natural Science (scheduled) — leave by 1:04',
    });
  });

  it('live and on time, live and late, live and early', () => {
    expect(lastBusText(message({ live: true }), names).body).toBe(
      'Still on campus? Route 2 at 1:08 from Natural Science (on time) — leave by 1:04',
    );
    expect(lastBusText(message({ live: true, delaySecs: 480 }), names).body).toBe(
      'Still on campus? Route 2 at 1:16 from Natural Science (8 min late) — leave by 1:12',
    );
    expect(lastBusText(message({ live: true, delaySecs: -240 }), names).body).toBe(
      'Still on campus? Route 2 at 1:04 from Natural Science (4 min early) — leave by 1:00',
    );
  });

  it.each([
    ['canceled', 'is cancelled'],
    ['skipped', 'won’t stop where you need it'],
    ['transfer', 'won’t connect with your transfer'],
    ['passed', 'has already left'],
  ] as const)('%s: says so and never gives a leave-by for it', (reason, words) => {
    const t = lastBusText(message({ broken: { reason, leg: 0 } }, false), names);
    expect(t.body).toBe(`Route 2 at 1:08 from Natural Science ${words}. Open the app for options.`);
    expect(t.body).not.toContain('leave by');
  });

  it('carries no class names or building codes (lock screen, §5.4)', () => {
    const t = lastBusText(message(), names);
    expect(`${t.title} ${t.body}`).not.toMatch(/\bNS\b|class|lecture/i);
  });
});
