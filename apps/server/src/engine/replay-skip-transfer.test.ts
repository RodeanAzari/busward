import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ScheduleItem } from '@busward/gtfs/day';
import type { WatchOption } from '@busward/gtfs/monitor';
import { alternativeFinder, planDay } from '@busward/gtfs/plan';
import type { StopWalk } from '@busward/gtfs/search';
import { parseStaticZip } from '@busward/gtfs/static';
import { indexFeed, timetableOn } from '@busward/gtfs/timetable';
import { namesFrom } from './monitor-loop.ts';
import { formatMessage, loadSnapshots, pollsFrom, replay } from './replay.ts';

// CLAUDE.md §5.6 "stop skipped" and "transfer missed" cases on matched real data from Wednesday
// 2026-12-02, cut from a capture of the whole LTC feed taken every ~30 s from 13:22 to 15:53
// Toronto (EST = UTC−5). Static: the schedule in force from 2026-11-29; every trip_id below is
// in it. Commutes come from the real planner on the static timetable, as in production, and a
// broken bus is re-planned from that same timetable (alternativeFinder), as the monitor loop does.
//
// Every expected value was worked out by hand from stop_times.txt and the raw snapshots,
// decoded with gtfs-realtime-bindings in a throwaway script (not this code). Times are Toronto
// time; alert text uses a 12-hour clock. leave_at = live departure − walk − 1 min (§5.3);
// heads-up when leave_at is ≤ 10 min away; an update when leave_at moves ≥ 3 min (§5.4); a
// timetable option is "leaving" at its departure − walk (search.ts). Campus stops are from
// data/campus/stand-in-stops.json.

const DAY = Temporal.PlainDate.from('2026-12-02');
const local = (hms: string) =>
  Temporal.ZonedDateTime.from(`2026-12-02T${hms}[America/Toronto]`).toInstant();
const clock = (i: Temporal.Instant) =>
  i.toZonedDateTimeISO('America/Toronto').toPlainTime().toString();
const NATSCI: StopWalk = { stopId: 'NATSCI', walkMin: 3 };

/** "02:2314252 DUNDADE2 14:36:00 → NATSCI", one per leg. */
const legs = (o: WatchOption | null | undefined) =>
  o?.legs.map(
    (l) => `${l.routeId}:${l.tripId} ${l.fromStopId} ${clock(l.departAt)} → ${l.toStopId}`,
  );

/** Plan one Wednesday class (building NS) from `home` with the real planner, then replay. */
async function run(
  set: string,
  home: StopWalk,
  campus: StopWalk,
  classStart: string,
  until?: string,
) {
  const dir = new URL(`../../../../data/fixtures/ltc/${set}`, import.meta.url).pathname;
  const tt = timetableOn(
    indexFeed(parseStaticZip(new Uint8Array(readFileSync(join(dir, 'static.zip'))))),
    DAY,
  );
  const startSecs = Temporal.PlainTime.from(classStart).since('00:00').total('seconds');
  const item: ScheduleItem = {
    id: 'c',
    buildingCode: 'NS',
    weekdays: [3],
    startSecs,
    endSecs: startSecs + 50 * 60,
    firstDate: DAY,
    lastDate: DAY,
    intervalWeeks: 1,
    exdates: [],
    kind: 'class',
  };
  const day = planDay(tt, {
    items: [item],
    calendar: { terms: [{ start: DAY, end: DAY }], closures: [] },
    overrides: { skips: [], pausedUntil: null },
    homes: [home],
    campusStops: new Map([['NS', [campus]]]),
    buildings: new Map(),
    settings: { arriveBufferMin: 10, homeGapMin: 180 },
  });
  const plan = day.commutes[0];
  if (plan?.kind !== 'outbound' || plan.status !== 'PLANNED') throw new Error('expected a plan');
  const polls = pollsFrom(await loadSnapshots(dir), until ? { until: local(until) } : {});
  const r = replay({
    polls,
    commutes: [
      {
        id: 'plan-1',
        watch: {
          primary: plan.primary,
          backup: plan.backup?.option ?? null,
          classStartAt: local(classStart),
        },
        headsUpMin: 10,
        quietHours: null,
        building: 'NS',
      },
    ],
    names: namesFrom(tt.index),
    findAlternative: alternativeFinder(tt, [home], [campus]),
  });
  return {
    polls,
    primary: legs(plan.primary),
    backup: legs(plan.backup?.option),
    messages: r.messages.map(formatMessage),
    phase: r.states.get('plan-1')?.phase,
    watch: r.watches.get('plan-1'),
  };
}

describe('replay of matched real snapshots, 2026-12-02: skipped stop and missed transfer (§5.6)', () => {
  it('home stop skipped after the heads-up: one update moving the student to the next bus (§5.3)', async () => {
    // Fixture ltc/2026-12-02-skip: route 02, the nine snapshots with headers 14:59:12 to
    // 15:03:22, about 30 s apart (every one in that span; nothing thinned).
    //
    // Class 15:30, target 15:20. Route 02 toward Natural Science (direction 1) from Dundas at
    // Adelaide WB (DUNDADE2, walk 3), stop_times.txt:
    //   2314217  DUNDADE2 14:51:00 (seq 31) → NATSCI 15:18:00 (seq 53)   door 15:21, after target
    //   2314252  DUNDADE2 14:36:00 (seq 37) → NATSCI 15:03:00 (seq 59)   door 15:06: primary
    //   2314253  DUNDADE2 15:06:00 (seq 37) → NATSCI 15:33:00 (seq 59)
    // So primary 2314252, backup 2314217.
    //
    // Live, 2314252 (bus 3553) runs about 32 min late, at DUNDADE2 per snapshot: 15:08:01,
    // 15:08:06, 15:08:32, 15:08:40, 15:08:40, 15:08:25, 15:09:21; then at 15:02:42 LTC marks
    // DUNDADE2 and every later stop on the trip SKIPPED (seqs 26–59, through NATSCI; the bus is
    // turned back early), and the 15:03:22 snapshot still does.
    //   14:59:12  bus 15:08:01 (+32:01), leave_at 15:04:01, 4:49 away: heads-up. NATSCI
    //             15:29:55 → door 15:32:55, 2:55 after class start, which the heads-up says
    //             ("(3 min late)", rounded up; founder answer to Q33), but the backup 2314217 is not
    //             catchable (the bus has passed DUNDADE2: the trip lists only seq 35 and on), so
    //             no switch to it.
    //   to 15:02:12  leave_at 15:04:06 … 15:05:21: never 3 min from what was said, never reached.
    //   15:02:42  home stop skipped, first seen: wait one poll (DECISIONS 2026-12-02).
    //   15:03:12  same feed, still skipped: re-plan (§5.3). The stored backup has gone. Every
    //             option timetabled to leave from 30 min before 15:03:12 on is checked on live
    //             data and the one reaching the door soonest is taken (none is in time; founder
    //             answer to Q38): 2314253, DUNDADE2 15:10:06 (+4:06), leave_at 15:06:06; NATSCI
    //             15:31:46 → door 15:34:46, 4.8 min after class start: "5 min late". The next,
    //             2314218 (DUNDADE2 15:21:00, NATSCI 15:45:07) and 2314254 (15:36:00, 16:00:13),
    //             arrive later. One update. A skipped stop has no live time, so the old bus is
    //             named by the 3:08 the heads-up gave, not its timetabled 2:36 (Q36).
    //   15:03:42  (feed 15:03:22) 2314253 at DUNDADE2 15:10:29, leave_at 15:06:29: nothing more.
    // Polls run to 15:03:42 so the last snapshot (header 15:03:22) is read.
    const r = await run(
      '2026-12-02-skip',
      { stopId: 'DUNDADE2', walkMin: 3 },
      NATSCI,
      '15:30',
      '15:03:42',
    );
    expect(r.polls.map((p) => clock(p.now))).toEqual([
      '14:59:12',
      '14:59:42',
      '15:00:12',
      '15:00:42',
      '15:01:12',
      '15:01:42',
      '15:02:12',
      '15:02:42',
      '15:03:12',
      '15:03:42',
    ]);
    expect(r.primary).toEqual(['02:2314252 DUNDADE2 14:36:00 → NATSCI']);
    expect(r.backup).toEqual(['02:2314217 DUNDADE2 14:51:00 → NATSCI']);
    expect(r.messages).toEqual([
      '19:59:12Z heads_up#0 sent | Leave in 5 min | Route 2 at 3:08 from Dundas at Adelaide WB · 32 min late · arrive NS 3:32 (3 min late)',
      "20:03:12Z update#0 sent | Route 2 at 3:08 won't stop where you need it · Leave at 3:06 | Take Route 2 at 3:10 from Dundas at Adelaide WB instead · 4 min late · arrive NS 3:34 (5 min late)",
    ]);
    expect(legs(r.watch?.primary)).toEqual(['02:2314253 DUNDADE2 15:06:00 → NATSCI']);
    expect(r.phase).toBe('REPLANNED');
  });

  it('transfer missed after the heads-up: the feeder runs late, one update to the next connection (§5.3)', async () => {
    // Fixture ltc/2026-12-02-transfer: routes 07 and 127, the eleven snapshots with headers
    // 13:54:22 to 13:59:32, about 30 s apart (every one in that span; nothing thinned).
    //
    // Class 15:30, target 15:20. From Southcrest at Gardenwood Dr WB (SOUTGAR1, walk 3), the
    // planner's own transfer search, on stop_times.txt:
    //   07  2315753  SOUTGAR1 14:08:33 (seq 45) → WESTMAL5 14:16:00 (seq 54)
    //   127 2317548  WESTMAL6 14:22:00 (seq 1)  → NATSCI 14:53:00 (seq 23)    door 14:56: primary
    //   07  2315754  SOUTGAR1 14:33:33 (seq 45) → WESTMAL5 14:41:00 (seq 54)
    //   127 2317550  WESTMAL6 14:52:00 (seq 1)  → NATSCI 15:23:00 (seq 23)    door 15:26: backup
    // (127 2317549 leaves WESTMAL6 at 14:37, before 2315754 arrives.) WESTMAL5 and WESTMAL6 are
    // about 35 m apart (stops.txt), inside the 150 m transfer distance.
    //
    // Live, every trip below has a bus named. Per snapshot, 2315753 at SOUTGAR1 / at WESTMAL5,
    // and 2317548 at WESTMAL6:
    //   13:54:22  14:10:06 / 14:16:48, 14:22:32   leave_at 14:06:06, 11:44 away: nothing yet
    //   13:54:52  same
    //   13:55:22  14:10:03 / 14:16:45, 14:22:32   leave_at 14:06:03, 10:41 away
    //   13:55:52  same, 10:11 away
    //   13:56:22  14:10:14 / 14:16:56, 14:22:32   leave_at 14:06:14, 9:52 away: heads-up. 1:41 late
    //             ("2 min late"); transfer 5:36; NATSCI 14:51:52 → door 14:54:52.
    //   13:56:52  14:10:44 / 14:17:26, 14:22:32   transfer 5:06
    //   13:57:22  14:11:17 / 14:18:09, 14:22:34   transfer 4:25
    //   13:57:52  14:11:48 / 14:18:40, 14:22:34   transfer 3:54, under the 4 min minimum: the
    //             feeder still leaves the student's stop, but the connection is gone (§5.3).
    //             First seen: wait one poll (DECISIONS 2026-12-02).
    //   13:58:22  14:12:17 / 14:19:09, 14:22:34   transfer 3:25, still broken: confirmed.
    //             Re-plan to the stored backup: 2315754 at SOUTGAR1 14:34:56 (+1:23, "1 min
    //             late"), leave_at 14:30:56; it reaches WESTMAL5 14:41:48, and 2317550 (not yet
    //             in the feed: timetable) leaves WESTMAL6 at 14:52:00, 10:12 later. NATSCI 15:23
    //             → door 15:26, before class. One update.
    //   13:59:02  14:12:05 / 14:18:57, 14:22:34   nothing (read at the 13:59:22 poll)
    //   13:59:32  same values (read at the 13:59:52 poll): nothing
    // Polls run to 13:59:52 so the last snapshot (header 13:59:32) is read.
    const r = await run(
      '2026-12-02-transfer',
      { stopId: 'SOUTGAR1', walkMin: 3 },
      NATSCI,
      '15:30',
      '13:59:52',
    );
    expect(r.polls.map((p) => clock(p.now))).toEqual([
      '13:54:22',
      '13:54:52',
      '13:55:22',
      '13:55:52',
      '13:56:22',
      '13:56:52',
      '13:57:22',
      '13:57:52',
      '13:58:22',
      '13:58:52',
      '13:59:22',
      '13:59:52',
    ]);
    expect(r.primary).toEqual([
      '07:2315753 SOUTGAR1 14:08:33 → WESTMAL5',
      '127:2317548 WESTMAL6 14:22:00 → NATSCI',
    ]);
    expect(r.backup).toEqual([
      '07:2315754 SOUTGAR1 14:33:33 → WESTMAL5',
      '127:2317550 WESTMAL6 14:52:00 → NATSCI',
    ]);
    expect(r.messages).toEqual([
      '18:56:22Z heads_up#0 sent | Leave in 10 min | Route 7 at 2:10 from Southcrest at Gardenwood Dr WB · 2 min late · arrive NS 2:54',
      "18:58:22Z update#0 sent | Your transfer won't connect · Leave at 2:30 | Take Route 7 at 2:34 from Southcrest at Gardenwood Dr WB instead · 1 min late · arrive NS 3:26 (on time)",
    ]);
    expect(legs(r.watch?.primary)).toEqual([
      '07:2315754 SOUTGAR1 14:33:33 → WESTMAL5',
      '127:2317550 WESTMAL6 14:52:00 → NATSCI',
    ]);
    expect(r.phase).toBe('REPLANNED');
  });
});
