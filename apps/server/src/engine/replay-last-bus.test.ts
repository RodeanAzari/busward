import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ScheduleItem } from '@busward/gtfs/day';
import { stepLastBus, type LastBusMessage, type LastBusWatch } from '@busward/gtfs/last-bus';
import { indexLive } from '@busward/gtfs/live';
import { planDay } from '@busward/gtfs/plan';
import { parseStaticZip } from '@busward/gtfs/static';
import { indexFeed, timetableOn, type FeedIndex } from '@busward/gtfs/timetable';
import { lastBusText } from './last-bus-text.ts';
import { namesFrom } from './monitor-loop.ts';
import { liveAt, loadSnapshots, pollsFrom, type Poll, type Snapshot } from './replay.ts';

// The last-bus warning on real live data: fixture ltc/2026-12-01-late (route 02, 72 Trip
// Updates snapshots, Tuesday 2026-12-01 23:44:57 to Wednesday 00:20:57 Toronto, 04:44:57Z to
// 05:20:57Z), with the static schedule in force from 2026-11-29.
//
// Route 2's real last bus home from Natural Science is 2314199 at 1:08, after the capture ends.
// So this case treats the 00:17 bus, 2314198 (NATSCI seq 1, 24:17:00 on Tuesday's service day,
// toward DUNDADE1 near home DUNDADE2), as if it were the last: the planner's own option for it,
// a class ending 23:30. Scheduled leave-by 00:17 − 3 min walk − 1 = 00:13 (05:13Z): 43 min
// after the class, a late day; due 15 min before, 04:58Z.
//
// What the snapshots say about 2314198 at NATSCI, decoded with gtfs-realtime-bindings in a
// throwaway script (not this code), header times:
//   04:44:57 … 05:02:47  departure 05:17:00Z, delay 0 (vehicle 3645 named)
//   05:03:17             departure 05:34:54Z, delay 1074 (one-snapshot glitch, +17:54)
//   05:03:47 … 05:11:17  05:17:00Z, delay 0;  then later: 05:17:17 (05:11:47) … 05:20:34 (05:20:57)

const SET = new URL('../../../../data/fixtures/ltc/2026-12-01-late', import.meta.url).pathname;
const TUE = Temporal.PlainDate.from('2026-12-01');
const local = (dateTime: string) =>
  Temporal.ZonedDateTime.from(`${dateTime}[America/Toronto]`).toInstant();
const clock = (i: Temporal.Instant) =>
  i.toZonedDateTimeISO('America/Toronto').toPlainTime().toString();

let index: FeedIndex;
let snapshots: Snapshot[];
let watch: LastBusWatch;

beforeAll(async () => {
  index = indexFeed(parseStaticZip(new Uint8Array(readFileSync(join(SET, 'static.zip')))));
  snapshots = await loadSnapshots(SET);
  const item: ScheduleItem = {
    id: 'c',
    buildingCode: 'NS',
    weekdays: [2],
    startSecs: 22 * 3600 + 30 * 60,
    endSecs: 23 * 3600 + 30 * 60,
    firstDate: TUE,
    lastDate: TUE,
    intervalWeeks: 1,
    exdates: [],
    kind: 'class',
  };
  const day = planDay(timetableOn(index, TUE), {
    items: [item],
    calendar: { terms: [{ start: TUE, end: TUE }], closures: [] },
    overrides: { skips: [], pausedUntil: null },
    homes: [{ stopId: 'DUNDADE2', walkMin: 4 }],
    campusStops: new Map([['NS', [{ stopId: 'NATSCI', walkMin: 3 }]]]),
    buildings: new Map(),
    settings: { arriveBufferMin: 10, homeGapMin: 180 },
  });
  const back = day.commutes[1];
  if (back?.kind !== 'return' || back.status !== 'PLANNED') throw new Error('no return plan');
  const bus = back.next.find((o) => o.legs[0]?.tripId === '2314198');
  if (bus === undefined) throw new Error('2314198 not among the buses home');
  watch = { readyAt: back.readyAt, lastBus: bus };
});

/** Step on every poll until the warning is sent, as the monitor loop does. */
function replayWarning(polls: readonly Poll[]) {
  for (const poll of polls) {
    const r = stepLastBus(watch, {
      now: poll.now,
      live: liveAt(poll, indexLive),
      quietHours: null,
      sentToday: 0,
    });
    if (r.action === 'send') return { at: poll.now, message: r.message };
  }
  return null;
}
const text = (m: LastBusMessage) => lastBusText(m, namesFrom(index));

describe('last-bus warning on the matched late-night capture', () => {
  it('the option is the real 00:17 bus from Natural Science', () => {
    expect(watch.lastBus.legs.map((l) => [l.tripId, l.fromStopId, l.fromSeq])).toEqual([
      ['2314198', 'NATSCI', 1],
    ]);
    expect(watch.lastBus.legs[0]?.departAt.toString()).toBe('2026-12-02T05:17:00Z');
    expect(watch.readyAt).toEqual(local('2026-12-01T23:30'));
  });

  it('every poll: sent once, at the first poll from 04:58Z, live and on time', () => {
    const sent = replayWarning(pollsFrom(snapshots));
    expect(sent?.at.toString()).toBe('2026-12-02T04:58:27Z');
    expect(sent?.message).toMatchObject({ ok: true, held: null, ttlSecs: 873 });
    expect(sent && text(sent.message)).toEqual({
      title: 'Last bus home',
      body: 'Still on campus? Route 2 at 12:17 from Natural Science (on time) — leave by 12:13',
    });
  });

  it('server back at 05:03:17Z, on the glitch: waits one poll, then the truth', () => {
    // The glitch moves leave-by to 00:30:54, so 15 min before is 00:15:54: not yet. The next
    // poll is back to 00:17 and the warning is already due.
    const polls = pollsFrom(snapshots, { from: Temporal.Instant.from('2026-12-02T05:03:17Z') });
    const sent = replayWarning(polls);
    expect(sent?.at.toString()).toBe('2026-12-02T05:03:47Z');
    expect(sent && clock(sent.message.trip.leaveAt)).toBe('00:13:00');
    expect(sent?.message.trip.live).toBe(true);
  });

  it('server back after leave-by (05:13:30Z), with the bus running 2 min late: sent, leave by 12:15', () => {
    // 05:13:17 snapshot: departure 05:18:49 (109 s late) → leave-by 00:14:49. Still catchable.
    const polls = pollsFrom(snapshots, { from: Temporal.Instant.from('2026-12-02T05:13:30Z') });
    const sent = replayWarning(polls);
    expect(sent?.at.toString()).toBe('2026-12-02T05:13:30Z');
    expect(sent && text(sent.message).body).toBe(
      'Still on campus? Route 2 at 12:18 from Natural Science (2 min late) — leave by 12:14',
    );
  });

  it('server back at 05:16Z, past even the live leave-by: no late warning', () => {
    const polls = pollsFrom(snapshots, { from: Temporal.Instant.from('2026-12-02T05:16:00Z') });
    expect(replayWarning(polls)).toBeNull();
  });
});
