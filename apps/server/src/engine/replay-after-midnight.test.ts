import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ScheduleItem } from '@busward/gtfs/day';
import { indexLive } from '@busward/gtfs/live';
import type { WatchOption } from '@busward/gtfs/monitor';
import { alternativeFinder, planDay, type PlannedOption } from '@busward/gtfs/plan';
import type { StopWalk } from '@busward/gtfs/search';
import { parseStaticZip } from '@busward/gtfs/static';
import { indexFeed, timetableOn, type FeedIndex } from '@busward/gtfs/timetable';
import { namesFrom } from './monitor-loop.ts';
import {
  formatMessage,
  loadSnapshots,
  pollsFrom,
  replay,
  type Poll,
  type Snapshot,
} from './replay.ts';

// CLAUDE.md §5.6 "trip after midnight", on matched real data: fixture ltc/2026-12-01-late (route
// 02), 72 Trip Updates snapshots from Tuesday 2026-12-01 23:44:57 to Wednesday 00:20:57 Toronto
// (04:44:57Z to 05:20:57Z, EST = UTC−5), about 30 s apart (40 s gaps at 23:48:57→23:49:37,
// 23:59:37→00:00:07… so some polls repeat the previous feed). Static: the schedule in force from
// 2026-11-29. Every live trip in it, before and after midnight, has start_date 20261201 (the
// Tuesday service day, §4.1 item 8); trips that start after midnight say so with start_time past
// 24:00:00 (2314235: "24:03:00").
//
// Every expected value was worked out by hand from stop_times.txt and the snapshots, decoded with
// gtfs-realtime-bindings in a throwaway script (not this code). Times are Toronto time; alert
// text uses a 12-hour clock, so 00:20 reads "12:20".
//
// Route 02 toward Natural Science (direction 1) at Dundas at Adelaide WB (DUNDADE2), service 2
// (weekdays), from stop_times.txt:
//   2314270  DUNDADE2 23:54:00 (seq 37) → NATSCI 24:08:00 (seq 59)   crosses midnight
//   2314235  DUNDADE2 24:17:00 (seq 31) → NATSCI 24:31:00 (seq 53)   all after midnight
//   2314271  DUNDADE2 24:54:00 (seq 37) → NATSCI 25:08:00 (seq 59)
// On service date 2026-12-01, 24:17:00 is Wednesday 2026-12-02 00:17 local.

const SET = new URL('../../../../data/fixtures/ltc/2026-12-01-late', import.meta.url).pathname;
const TUE = Temporal.PlainDate.from('2026-12-01');
const WED = Temporal.PlainDate.from('2026-12-02');
const local = (dateTime: string) =>
  Temporal.ZonedDateTime.from(`${dateTime}[America/Toronto]`).toInstant();
const wall = (i: Temporal.Instant) =>
  i.toZonedDateTimeISO('America/Toronto').toPlainDateTime().toString();
const NATSCI: StopWalk = { stopId: 'NATSCI', walkMin: 3 };

let index: FeedIndex;
let snapshots: Snapshot[];
let polls: Poll[];

beforeAll(async () => {
  index = indexFeed(parseStaticZip(new Uint8Array(readFileSync(join(SET, 'static.zip')))));
  snapshots = await loadSnapshots(SET);
  polls = pollsFrom(snapshots);
});

/** "2026-12-01 02:2314235 DUNDADE2 2026-12-02T00:17:00 → NATSCI 2026-12-02T00:31:00". */
const legs = (o: WatchOption | PlannedOption | null | undefined) =>
  o?.legs.map(
    (l) =>
      `${l.serviceDate.toString()} ${l.routeId}:${l.tripId} ${l.fromStopId} ${wall(l.departAt)} → ${l.toStopId} ${wall(l.arriveAt)}`,
  );

/** One class at building NS on `date` with the real planner. */
function plan(date: Temporal.PlainDate, home: StopWalk, start: string, end: string) {
  const secs = (hm: string) => Temporal.PlainTime.from(hm).since('00:00').total('seconds');
  const item: ScheduleItem = {
    id: 'c',
    buildingCode: 'NS',
    weekdays: [date.dayOfWeek],
    startSecs: secs(start),
    endSecs: secs(end),
    firstDate: date,
    lastDate: date,
    intervalWeeks: 1,
    exdates: [],
    kind: 'class',
  };
  const tt = timetableOn(index, date);
  const day = planDay(tt, {
    items: [item],
    calendar: { terms: [{ start: date, end: date }], closures: [] },
    overrides: { skips: [], pausedUntil: null },
    homes: [home],
    campusStops: new Map([['NS', [NATSCI]]]),
    buildings: new Map(),
    settings: { arriveBufferMin: 10, homeGapMin: 180 },
  });
  return { tt, day, classStartAt: local(`${date.toString()}T${start}`) };
}

/** Plan a Wednesday class from DUNDADE2 and replay every snapshot through the monitor. */
function run(walkMin: number, start: string, headsUpMin = 10, replayed: Poll[] = polls) {
  const home = { stopId: 'DUNDADE2', walkMin };
  const { tt, day, classStartAt } = plan(WED, home, start, '23:00');
  const p = day.commutes[0];
  if (p?.kind !== 'outbound' || p.status !== 'PLANNED') throw new Error('expected a plan');
  const r = replay({
    polls: replayed,
    commutes: [
      {
        id: 'plan-1',
        watch: { primary: p.primary, backup: p.backup?.option ?? null, classStartAt },
        headsUpMin,
        quietHours: null,
        building: 'NS',
      },
    ],
    names: namesFrom(tt.index),
    findAlternative: alternativeFinder(tt, [home], [NATSCI]),
  });
  return {
    primary: legs(p.primary),
    backup: legs(p.backup?.option),
    messages: r.messages.map(formatMessage),
    phase: r.states.get('plan-1')?.phase,
    watch: r.watches.get('plan-1'),
  };
}

describe('trip after midnight (§4.2, §5.6): matched late-night capture', () => {
  it('the capture is what the tests assume: 72 polls-worth of snapshots, trips on the Tuesday service day', () => {
    expect(snapshots).toHaveLength(72);
    expect(polls[0]?.now.toString()).toBe('2026-12-02T04:44:57Z');
    expect(polls.at(-1)?.now.toString()).toBe('2026-12-02T05:20:57Z');
    const staticTrips = new Set(index.feed.trips.map((t) => t.tripId));
    for (const s of snapshots) {
      for (const t of s.feed.trips) {
        expect(t.startDate.toString()).toBe('2026-12-01');
        expect(staticTrips.has(t.tripId)).toBe(true);
      }
    }
  });

  it('live data for an after-midnight trip is found on its service date (12-01), not the calendar date', () => {
    // Snapshot with header 00:00:07 Wednesday: 2314235 at DUNDADE2 (seq 31) departs 00:21:46,
    // scheduled_time 00:17:00 (= 24:17:00 on 2026-12-01).
    const s = snapshots.find((x) => x.feed.timestamp.toString() === '2026-12-02T05:00:07Z');
    if (s === undefined) throw new Error('missing snapshot');
    const live = indexLive(s.feed);
    const at = live.at('2314235', TUE, 31, 'DUNDADE2');
    expect(at.kind).toBe('predicted');
    if (at.kind !== 'predicted') return;
    expect(wall(at.departAt)).toBe('2026-12-02T00:21:46');
    expect(wall(at.departScheduledAt ?? at.departAt)).toBe('2026-12-02T00:17:00');
    expect(live.at('2314235', WED, 31, 'DUNDADE2').kind).toBe('none');
  });

  it('plan: a 00:50 Wednesday class is reached by Tuesday service-day trips timed past 24:00:00', () => {
    // Target 00:40. 2314235: DUNDADE2 24:17 → NATSCI 24:31, door 00:34 (walk 3): the latest that
    // fits. Backup 2314271 (DUNDADE2 24:54, door 01:11, 21 min late). Safe 2314270, which leaves
    // on Tuesday 23:54 and arrives Wednesday 00:08.
    const { day } = plan(WED, { stopId: 'DUNDADE2', walkMin: 4 }, '00:50', '01:40');
    const p = day.commutes[0];
    if (p?.kind !== 'outbound' || p.status !== 'PLANNED') throw new Error('expected a plan');
    expect(wall(p.targetAt)).toBe('2026-12-02T00:40:00');
    expect(legs(p.primary)).toEqual([
      '2026-12-01 02:2314235 DUNDADE2 2026-12-02T00:17:00 → NATSCI 2026-12-02T00:31:00',
    ]);
    expect(wall(p.primary.leaveAt)).toBe('2026-12-02T00:13:00');
    expect(wall(p.primary.doorArrivalAt)).toBe('2026-12-02T00:34:00');
    expect(legs(p.backup?.option)).toEqual([
      '2026-12-01 02:2314271 DUNDADE2 2026-12-02T00:54:00 → NATSCI 2026-12-02T01:08:00',
    ]);
    expect(p.backup?.minutesLate).toBe(21);
    expect(legs(p.safe)).toEqual([
      '2026-12-01 02:2314270 DUNDADE2 2026-12-01T23:54:00 → NATSCI 2026-12-02T00:08:00',
    ]);
  });

  it('plan: the trip home after a class ending 23:50 lists buses past midnight, last bus at 25:08:00', () => {
    // Route 02 direction 0 from NATSCI (walk 3) to Dundas at Adelaide EB (DUNDADE1, 24 m from the
    // home stop), from stop_times.txt: 2314162 23:57 → 24:14, 2314198 24:17 → 24:34, 2314163
    // 24:37 → 24:54, 2314199 25:08 → 25:30 (the last). 2314197 (23:42) leaves before the class
    // ends.
    const { day } = plan(TUE, { stopId: 'DUNDADE2', walkMin: 4 }, '21:00', '23:50');
    const r = day.commutes[1];
    if (r?.kind !== 'return' || r.status !== 'PLANNED') throw new Error('expected a return');
    expect(r.next.map((o) => legs(o))).toEqual([
      ['2026-12-01 02:2314162 NATSCI 2026-12-01T23:57:00 → DUNDADE1 2026-12-02T00:14:00'],
      ['2026-12-01 02:2314198 NATSCI 2026-12-02T00:17:00 → DUNDADE1 2026-12-02T00:34:00'],
      ['2026-12-01 02:2314163 NATSCI 2026-12-02T00:37:00 → DUNDADE1 2026-12-02T00:54:00'],
    ]);
    expect(legs(r.lastBus)).toEqual([
      '2026-12-01 02:2314199 NATSCI 2026-12-02T01:08:00 → DUNDADE1 2026-12-02T01:30:00',
    ]);
    expect(wall(r.lastBus.doorArrivalAt)).toBe('2026-12-02T01:34:00');
  });

  it('replay, bus after midnight running 4 min late: heads-up and leave now at the live times', () => {
    // Class 00:50, walk 4: leave_at = live departure − 5 min. Primary 2314235 (DUNDADE2 00:17).
    // Live departure at DUNDADE2, per poll: 00:25:49 at first, drifting down to 00:20:17 by
    // 00:06:57, then back up to 00:22:20 at 00:17:27. Heads-up at the first poll with leave_at
    // ≤ 10 min away: 00:05:57 (feed 00:05:47: bus 00:20:43, leave_at 00:15:43, 9:46 away; at
    // 00:05:27 it was 10:24). Bus 3:43 late; NATSCI 00:35:41 → door 00:38:41. leave_at then stays
    // within 00:15:17–00:17:20 (under 3 min from what was said: no update). Leave now at 00:17:27
    // (feed 00:17:27: bus 00:22:20, leave_at 00:17:20; at 00:16:57 it was 00:17:02). Backup
    // 2314271 then: DUNDADE2 00:54:00, NATSCI 01:08:58 → door 01:11:58, 21.97 min after class.
    const r = run(4, '00:50');
    expect(r.primary).toEqual([
      '2026-12-01 02:2314235 DUNDADE2 2026-12-02T00:17:00 → NATSCI 2026-12-02T00:31:00',
    ]);
    expect(r.messages).toEqual([
      '05:05:57Z heads_up#0 sent | Leave in 10 min | Route 2 at 12:20 from Dundas at Adelaide WB · 4 min late · arrive NS 12:38',
      '05:17:27Z leave_now#0 sent | Leave now | Route 2 in 5 min from Dundas at Adelaide WB · backup 12:54 (22 min late)',
    ]);
    expect(r.phase).toBe('LEAVE_SENT');
  });

  it('replay, late bus after midnight catching up: an update moves the leave time 3 min earlier (§5.3)', () => {
    // Same bus, walk 10, heads-up 30 min (a valid setting) so the alert falls at the start of the
    // capture. First poll 23:44:57: bus 00:25:49 (+8:49), leave_at 00:14:49, 29:52 away: heads-up;
    // NATSCI 00:41:45 → door 00:44:45. At 23:51:57 (feed 23:51:37): bus 00:22:49, leave_at
    // 00:11:49, exactly 3:00 earlier: update; NATSCI 00:38:16 → door 00:41:16; backup 2314271 at
    // 00:55:31, door 01:10:20 + 3 = 01:13:20, 23.3 min late. leave_at then moves at most 2:32
    // from 00:11:49. Leave now at 00:10:57 (feed 00:10:47: bus 00:21:38, leave_at 00:10:38; at
    // 00:10:27 it was 00:10:29). Backup then 00:54:00, door 01:08:43 + 3 = 01:11:43.
    const r = run(10, '00:50', 30);
    expect(r.messages).toEqual([
      '04:44:57Z heads_up#0 sent | Leave in 30 min | Route 2 at 12:25 from Dundas at Adelaide WB · 9 min late · arrive NS 12:44',
      '04:51:57Z update#0 sent | Leave at 12:11 · 6 min late | Route 2 at 12:22 from Dundas at Adelaide WB · arrive NS 12:41 · backup 12:55 (24 min late)',
      '05:10:57Z leave_now#0 sent | Leave now | Route 2 in 11 min from Dundas at Adelaide WB · backup 12:54 (22 min late)',
    ]);
    expect(r.phase).toBe('LEAVE_SENT');
  });

  it('replay, bus crossing midnight for a Wednesday class: alerts on Tuesday night, done once it passes', () => {
    // Class 00:25 Wednesday, target 00:15: 2314270 DUNDADE2 Tuesday 23:54 → NATSCI 00:08, door
    // 00:11. Walk 4. First poll 23:44:57: bus 23:54:47 (+0:47), leave_at 23:49:47, 4:50 away:
    // heads-up; NATSCI 00:03:43 (early at the end of the line) → door 00:06:43. Leave now at
    // 23:49:57 (feed 23:49:37: bus 23:54:50, leave_at 23:49:50; at 23:49:27 the 23:48:57 feed
    // gave 23:50:05). Backup 2314235 then: DUNDADE2 00:23:16, NATSCI 00:39:12 → door 00:42:12,
    // 17.2 min late. The 23:56:37 feed still lists DUNDADE2 (seq 37, timed 23:56:31, before its
    // header). From the 23:57:07 feed 2314270 no longer lists it, while still listing stale
    // updates for seqs 1–8 (times around 23:33, before the header): the stop reads as passed
    // (live.ts), so the commute is done at the 23:57:27 poll, with nothing more sent. (Before
    // stale updates were recognised, it fell back to the timetable and was done 5 min after
    // 23:54:00, at the 23:59:27 poll.)
    const r = run(4, '00:25');
    expect(r.primary).toEqual([
      '2026-12-01 02:2314270 DUNDADE2 2026-12-01T23:54:00 → NATSCI 2026-12-02T00:08:00',
    ]);
    expect(r.backup).toEqual([
      '2026-12-01 02:2314235 DUNDADE2 2026-12-02T00:17:00 → NATSCI 2026-12-02T00:31:00',
    ]);
    expect(r.messages).toEqual([
      '04:44:57Z heads_up#0 sent | Leave in 5 min | Route 2 at 11:54 from Dundas at Adelaide WB · 1 min late · arrive NS 12:06',
      '04:49:57Z leave_now#0 sent | Leave now | Route 2 in 5 min from Dundas at Adelaide WB · backup 12:23 (18 min late)',
    ]);
    expect(r.phase).toBe('DONE');
    const upTo = (until: string) =>
      run(4, '00:25', 10, pollsFrom(snapshots, { until: Temporal.Instant.from(until) })).phase;
    expect(upTo('2026-12-02T04:56:57Z')).toBe('LEAVE_SENT');
    expect(upTo('2026-12-02T04:57:27Z')).toBe('DONE');
  });
});
