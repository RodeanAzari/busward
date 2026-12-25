// Translating a monitored commute's stored JSON to a new feed version (carry-over.ts). The plans
// are real: planned on the LTC schedule in force from 2026-11-29 (routes 02, 04, 10, 17), stored
// as JSON, then given the ids the previous zip would have had (every trip_id and stop_sequence
// different, §4.1 item 9). Translating them must give back exactly the plan as it was.
// The database side and the alerts are in feed-swap.test.ts.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { INITIAL_STATE } from '@busward/gtfs/monitor';
import { planDay } from '@busward/gtfs/plan';
import { parseStaticZip } from '@busward/gtfs/static';
import { indexFeed, timetableOn } from '@busward/gtfs/timetable';
import { z } from 'zod';
import { translate } from './carry-over.ts';

const feed = parseStaticZip(
  new Uint8Array(
    readFileSync(new URL('../../../../data/fixtures/ltc/2026-11-25/static.zip', import.meta.url)),
  ),
);
const MONDAY = Temporal.PlainDate.from('2026-11-30');
const tt = timetableOn(indexFeed(feed), MONDAY);

/** Monday's plans for one class at 10:30 (campus stop NATSCI): [outbound, return]. */
function plans(home: string): [string, string] {
  const { commutes } = planDay(tt, {
    items: [
      {
        id: 'lec',
        buildingCode: 'NS',
        weekdays: [1],
        startSecs: 10.5 * 3600,
        endSecs: 11 * 3600 + 20 * 60,
        firstDate: MONDAY,
        lastDate: MONDAY,
        intervalWeeks: 1,
        exdates: [],
        kind: 'class',
      },
    ],
    calendar: { terms: [{ start: MONDAY, end: MONDAY }], closures: [] },
    overrides: { skips: [], pausedUntil: null },
    homes: [{ stopId: home, walkMin: 5 }],
    campusStops: new Map([['NS', [{ stopId: 'NATSCI', walkMin: 3 }]]]),
    buildings: new Map(),
    settings: { arriveBufferMin: 10, homeGapMin: 180 },
  });
  if (commutes.length !== 2 || commutes.some((c) => c.status !== 'PLANNED')) {
    throw new Error('not planned');
  }
  return [JSON.stringify(commutes[0]), JSON.stringify(commutes[1])];
}
// EDENVERU → NATSCI needs a transfer (plan.test.ts): 04 then 02.
//   primary 2314904+2314242, backup 2314903+2314207, safe 2314905+2314206
const [OUT, BACK] = plans('EDENVERU');
const PRIMARY = '2314904';
const BACKUP = '2314903';

/** As the previous version had it: "9" before every trip_id, every stop_sequence 100 higher. */
const old = (json: string) =>
  json
    .replace(/"tripId":"/g, '"tripId":"9')
    .replace(/"(fromSeq|toSeq)":(\d+)/g, (_, k: string, n: string) => `"${k}":${String(+n + 100)}`);
const parse = (json: string): unknown => JSON.parse(json);
const Any = z.record(z.string(), z.unknown());
const told = (tripId: string) => ({ leaveAt: '2026-11-30T14:15:25Z', tripId, departAt: null });
const state = (over: object) => ({ ...INITIAL_STATE, phase: 'HEADS_UP_SENT', sent: 1, ...over });

describe('translate', () => {
  it('moves both legs of every option to the new ids and changes nothing else', () => {
    expect(old(OUT)).not.toBe(OUT);
    expect(OUT.match(/"tripId"/g)).toHaveLength(6); // three options of two legs
    expect(translate(tt, { plan: parse(old(OUT)), monitor: null })).toEqual({
      plan: parse(OUT),
      monitor: null,
    });
  });

  it('moves a trip home: the next buses and the last bus', () => {
    expect(translate(tt, { plan: parse(old(BACK)), monitor: { phase: 'DONE' } })).toEqual({
      plan: parse(BACK),
      monitor: { phase: 'DONE' },
    });
  });

  it('moves the bus the student was told and the one being confirmed', () => {
    const s = (p: string) =>
      state({ told: told(`${p}${PRIMARY}`), confirming: `${p}${PRIMARY}`, someday: 'kept' });
    expect(translate(tt, { plan: parse(old(OUT)), monitor: s('9') })?.monitor).toEqual(s(''));
  });

  it('moves a pending intent with its own state and plan', () => {
    // A switch to the backup, sent but not yet saved.
    const switched = (json: string) => {
      const plan = Any.parse(parse(json));
      return { ...plan, primary: Any.parse(plan.backup).option, backup: null, safe: null };
    };
    const monitor = (p: string, json: string) => ({
      ...state({ told: told(`${p}${PRIMARY}`), confirming: `${p}${PRIMARY}` }),
      pending: {
        kind: 'update',
        sequence: 0,
        state: state({ phase: 'REPLANNED', told: told(`${p}${BACKUP}`) }),
        plan: switched(json),
      },
    });
    expect(translate(tt, { plan: parse(old(OUT)), monitor: monitor('9', old(OUT)) })).toEqual({
      plan: parse(OUT),
      monitor: monitor('', OUT),
    });
  });

  it('changes nothing in a commute already on the new ids', () => {
    const stored = { plan: parse(OUT), monitor: state({ told: told(PRIMARY) }) };
    expect(translate(tt, stored)).toEqual(stored);
  });

  describe('leaves the whole commute alone', () => {
    // Retimed: the new version runs this leg a minute later than the old one did.
    const retimed = (json: string, tripId: string) => {
      const out = json.replace(
        new RegExp(`("tripId":"9${tripId}".*?"departAt":")([^"]+)`),
        (_, head: string, t: string) =>
          head + Temporal.Instant.from(t).subtract({ minutes: 1 }).toString(),
      );
      if (out === json) throw new Error(`no leg on ${tripId}`);
      return out;
    };

    it.each([
      ['the first leg', PRIMARY],
      ['the second leg', '2314242'],
      ['the backup', '2314207'],
    ])('when %s has no match', (_, tripId) => {
      expect(translate(tt, { plan: parse(retimed(old(OUT), tripId)), monitor: null })).toBeNull();
    });

    it('when only the pending plan has no match', () => {
      const pending = {
        kind: 'update',
        sequence: 0,
        state: state({}),
        plan: parse(retimed(old(OUT), PRIMARY)),
      };
      const stored = { plan: parse(old(OUT)), monitor: { ...state({}), pending } };
      expect(translate(tt, stored)).toBeNull();
    });

    it('when a leg matches two trips', () => {
      // The new version also runs 2314242 as a second trip (LTC runs such pairs: same-ride.test).
      const twin = <T extends { tripId: string }>(rows: T[]) => [
        ...rows,
        ...rows.filter((r) => r.tripId === '2314242').map((r) => ({ ...r, tripId: 'twin' })),
      ];
      const doubled = timetableOn(
        indexFeed({ ...feed, trips: twin(feed.trips), stopTimes: twin(feed.stopTimes) }),
        MONDAY,
      );
      expect(translate(doubled, { plan: parse(old(OUT)), monitor: null })).toBeNull();
    });

    it('when the new version gives another bus the id the student was told', () => {
      // Told about a bus in neither plan (a switch held by quiet hours). Its id now means the
      // primary: the monitor would think the student already knows the bus.
      const monitor = state({ told: told(PRIMARY) });
      expect(translate(tt, { plan: parse(old(OUT)), monitor })).toBeNull();
    });
  });

  it('keeps the id of a told bus that is in neither plan, so the switch is still news', () => {
    const monitor = state({ told: told('9999999') });
    expect(translate(tt, { plan: parse(old(OUT)), monitor })?.monitor).toEqual(monitor);
  });

  it('refuses a stored plan it cannot read, rather than half-translating it', () => {
    expect(() => translate(tt, { plan: { primary: { legs: [] } }, monitor: null })).toThrow();
  });
});
