import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ScheduleItem } from '@busward/gtfs/day';
import { indexLive } from '@busward/gtfs/live';
import { forecast, type WatchOption } from '@busward/gtfs/monitor';
import { alternativeFinder, planDay } from '@busward/gtfs/plan';
import type { StopWalk } from '@busward/gtfs/search';
import { parseStaticZip } from '@busward/gtfs/static';
import { indexFeed, timetableOn } from '@busward/gtfs/timetable';
import { namesFrom } from './monitor-loop.ts';
import { formatMessage, loadSnapshots, pollsFrom, replay, type Snapshot } from './replay.ts';

// CLAUDE.md §5.6 "cancelled before / after the heads-up" and a timed wait (layover), on matched
// real data from Wednesday 2026-12-02, cut from a capture of the whole LTC feed taken every ~30 s
// from 13:22 to 18:57 Toronto (EST = UTC−5). Static: the schedule in force from 2026-11-29; every
// trip_id below is in it. Commutes come from the real planner on the static timetable, as in
// production, and a broken bus is re-planned from that same timetable (alternativeFinder), as the
// monitor loop does. Each fixture holds one route, so the planner sees only that route.
//
// Every expected value was worked out by hand from stop_times.txt and the raw snapshots, decoded
// with gtfs-realtime-bindings in a throwaway script (not this code). Times are Toronto time;
// alert text uses a 12-hour clock. leave_at = live departure − walk − 1 min (§5.3); heads-up when
// leave_at is ≤ 10 min away; leave now once it has passed (up to 90 s past: Q32); an update when
// leave_at moves ≥ 3 min (§5.4); at most 4 pushes a commute, one kept for "leave now" until it is
// sent (§5.4), but a switch away from a cancelled bus is always sent (Q37); a cancelled bus is
// replaced by the catchable option reaching the door soonest on live times, or, if some arrive
// before class, the one of those leaving latest (Q38); a timetable option is "leaving" at its
// departure − walk (search.ts). Campus stops are from data/campus/stand-in-stops.json.
// Q32–Q38: OPEN_QUESTIONS, answered by the founder 2026-12-03.
//
// The snapshots are thinned to the ones each event turns on, and polls run in short windows
// around those events (30 s apart, on the :01/:31 grid of a replay of the whole capture). The
// monitor's state changes only when it sends or switches, so the polls left out change nothing:
// a throwaway replay of every snapshot of the route, every 30 s through the whole span, gave the
// same messages at the same times (and nothing else up to the end of each window list).

const DAY = Temporal.PlainDate.from('2026-12-02');
const local = (hms: string) =>
  Temporal.ZonedDateTime.from(`2026-12-02T${hms}[America/Toronto]`).toInstant();
const clock = (i: Temporal.Instant) =>
  i.toZonedDateTimeISO('America/Toronto').toPlainTime().toString();
const DELAHALL: StopWalk = { stopId: 'DELAHALL', walkMin: 6 };
const NATSCI: StopWalk = { stopId: 'NATSCI', walkMin: 3 };

/** "13:2317824 WELLHOR1 16:25:13 → DELAHALL", one per leg. */
const legs = (o: WatchOption | null | undefined) =>
  o?.legs.map(
    (l) => `${l.routeId}:${l.tripId} ${l.fromStopId} ${clock(l.departAt)} → ${l.toStopId}`,
  );

const dirOf = (set: string) =>
  new URL(`../../../../data/fixtures/ltc/${set}`, import.meta.url).pathname;

/** The snapshot whose feed header is `hms` (Toronto). */
function snapshotAt(snapshots: readonly Snapshot[], hms: string): Snapshot {
  const s = snapshots.find((x) => x.feed.timestamp.equals(local(hms)));
  if (s === undefined) throw new Error(`fixture changed: no snapshot with header ${hms}`);
  return s;
}

/**
 * Plan one Wednesday class (building NS) from `home` with the real planner, then replay polls
 * every 30 s through each [from, until] window.
 */
async function run(
  set: string,
  home: StopWalk,
  campus: StopWalk,
  classStart: string,
  windows: readonly (readonly [string, string])[],
) {
  const dir = dirOf(set);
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
  const snapshots = await loadSnapshots(dir);
  const polls = windows.flatMap(([from, until]) =>
    pollsFrom(snapshots, { from: local(from), until: local(until) }),
  );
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
    snapshots,
    polls: polls.map(
      (p) => `${clock(p.now)} ${p.snapshot === null ? '-' : clock(p.snapshot.feed.timestamp)}`,
    ),
    primary: legs(plan.primary),
    backup: legs(plan.backup?.option),
    planBackup: plan.backup?.option ?? null,
    messages: r.messages.map(formatMessage),
    /** Messages with the "I missed it" button (alert-text.ts offersMissed). */
    withMissed: r.messages
      .filter((m) => m.missedAction)
      .map((m) => `${m.kind}#${String(m.sequence)}`),
    phase: r.states.get('plan-1')?.phase,
    sent: r.states.get('plan-1')?.sent,
    watch: r.watches.get('plan-1'),
  };
}

describe('replay of matched real snapshots, 2026-12-02: cancelled trips (§5.6)', () => {
  // Fixture ltc/2026-12-02-cancel: route 13, the 27 snapshots with headers 15:55:02, 15:55:32,
  // 16:03:22, 16:08:32, 16:09:02, 16:09:32, 16:10:02, 16:18:53, 16:19:23, 16:19:53, 16:22:03,
  // 16:22:33, 16:27:13, 16:27:43, 16:36:23, 16:36:53, 16:44:13, 16:44:43, 16:45:13, 16:45:43,
  // 16:46:13, 16:46:43, 16:47:13, 16:50:23, 16:50:53, 16:54:03 and 16:54:33 (16:44:13, 16:44:43
  // and the last four are no longer read; kept so the earlier cut stays byte-identical).
  // The windows below were checked against a throwaway replay of every snapshot of route 13
  // from 15:55 to 16:56: it gives the same messages at the same times, and nothing else.
  //
  // Trip 2317824 (route 13 toward Masonville, direction 1), stop_times.txt: White Oaks Mall
  // WHITOMA1 16:05:00 (seq 1) … Wellington at Horton WELLHOR1 16:25:13 (seq 17) … Delaware Hall
  // DELAHALL 16:46:00 (seq 32). A bus (3571) is named from 14:52; the trip is never under way:
  // at 16:08:32 its first stop is still predicted at 16:23:58 (+18:58). LTC marks it CANCELED,
  // every stop SKIPPED, in the 16:09:02 feed. Class 17:15 (target 17:05) for both students.

  it(
    'cancelled before the heads-up: quiet switch to the one bus still in time, a late-running earlier one (§5.3)',
    { timeout: 30_000 },
    async () => {
      // Home Wellington at Horton Station NB (WELLHOR1, walk 6), campus DELAHALL (walk 6).
      // Route 13 from WELLHOR1 to DELAHALL, stop_times.txt:
      //   2394501  16:04:13 (seq 17) → 16:25 (seq 32)
      //   2317823  16:10:13 (seq 43) → 16:31 (seq 58)
      //   2317824  16:25:13 (seq 17) → 16:46 (seq 32)   door 16:52: latest arriving by 17:05: primary
      //   2317825  16:40:13 (seq 43) → 17:01 (seq 58)   door 17:07: earliest of those leaving later:
      //            backup
      // Live, WELLHOR1 departure → leave_at (departure − 7 min):
      //   16:09:01 (feed 16:08:32)  2317824 16:44:19 → leave_at 16:37:19, 28:18 away: nothing yet.
      //             DELAHALL 17:06:35 → door 17:12:35, before class: no reason to switch.
      //   16:09:31 (feed 16:09:02)  2317824 CANCELED, first seen: wait one poll (DECISIONS
      //             2026-12-02).
      //   16:10:01 (feed 16:09:32)  still CANCELED. Every option timetabled to leave from 15:40:01
      //             on is checked on live data (Q38):
      //               2394501  16:11:29, leave_at 16:04:29: 5:32 past, cannot be caught
      //               2317823  16:16:09 (+5:56), leave_at 16:09:09: 52 s past, still catchable;
      //                        DELAHALL 16:36:33 → door 16:42:33, before class: the only one in time
      //               2317825  17:08:53, DELAHALL 17:29:17 → door 17:35:17
      //               2317826  17:03:54, DELAHALL 17:26:10 → door 17:32:10
      //               2394502  16:57:53, DELAHALL 17:22:02 → door 17:28:02
      //             The stored backup (2317825) would get there 20 min after class starts, 53 min
      //             after 2317823. Nothing has been said, so the switch is quiet (§5.3) and the new
      //             bus gets its alerts as usual: its leave_at has passed, so "Leave now", the bus
      //             in 6:08. New backup (timetable, leaving at or after 16:16:10, i.e. departing ≥
      //             16:22:10): 2317825, live 17:08:53, door 17:35:17, 20.3 min after class: "21 min
      //             late". (Before Q38 the stored backup was promoted and the student heard nothing
      //             until a heads-up at 16:51 for a bus arriving 19 min late.)
      //   (to 16:18:31 2317823 is predicted 16:16:39 … 16:18:19: leave_at at most 2:10 from the
      //   16:09:09 told; "leave now" sent, so nothing)
      //   16:19:01 (feed 16:18:53)  16:18:48 → leave_at 16:11:48, 2:39 from what was said: nothing.
      //   16:19:31 (feed 16:19:23)  16:19:18 (+9:05) → leave_at 16:12:18, moved 3:09: update. After
      //             "leave now", so it gives the bus's new time, no leave time (Q35): "Route 13 now
      //             at 4:19 · 9 min late". DELAHALL 16:39:26 → door 16:45:26, in time. Backup
      //             2317825: WELLHOR1 17:05:52, DELAHALL 17:26:00 → door 17:32:00, 17.0 min after
      //             class: "17 min late".
      //   16:20:01 (feed 16:19:53)  WELLHOR1 no longer listed for 2317823 (the bus has left it):
      //             done.
      const r = await run(
        '2026-12-02-cancel',
        { stopId: 'WELLHOR1', walkMin: 6 },
        DELAHALL,
        '17:15',
        [
          ['16:09:01', '16:10:01'],
          ['16:19:01', '16:20:01'],
        ],
      );
      expect(r.polls).toEqual([
        '16:09:01 16:08:32',
        '16:09:31 16:09:02',
        '16:10:01 16:09:32',
        '16:19:01 16:18:53',
        '16:19:31 16:19:23',
        '16:20:01 16:19:53',
      ]);
      expect(r.primary).toEqual(['13:2317824 WELLHOR1 16:25:13 → DELAHALL']);
      expect(r.backup).toEqual(['13:2317825 WELLHOR1 16:40:13 → DELAHALL']);
      expect(r.messages).toEqual([
        '21:10:01Z leave_now#0 sent | Leave now | Route 13 in 6 min from Wellington at Horton Station NB · backup 5:08 (21 min late)',
        '21:19:31Z update#0 sent | Route 13 now at 4:19 · 9 min late | From Wellington at Horton Station NB · arrive NS 4:45 · backup 5:05 (17 min late)',
      ]);
      // The update replaces the leave-now on the lock screen for the same bus the student is
      // heading to, so it keeps the "I missed it" button (§5.3; DECISIONS 2026-12-07).
      expect(r.withMissed).toEqual(['leave_now#0', 'update#0']);
      expect(legs(r.watch?.primary)).toEqual(['13:2317823 WELLHOR1 16:10:13 → DELAHALL']);
      expect(legs(r.watch?.backup)).toEqual(['13:2317825 WELLHOR1 16:40:13 → DELAHALL']);
      expect(r.phase).toBe('DONE');
    },
  );

  it(
    'cancelled after the heads-up: the switch is sent despite the per-commute cap (§5.3, §5.4)',
    { timeout: 30_000 },
    async () => {
      // Home White Oaks Mall Stop 2 (WHITOMA1, walk 5), campus DELAHALL (walk 6).
      // Route 13 from WHITOMA1 to DELAHALL, stop_times.txt:
      //   2317824  16:05 (seq 1) → 16:46 (seq 32)    door 16:52: primary
      //   2317825  16:05 (seq 1) → 17:01 (seq 58)    leaves no later than the primary: not a backup
      //   2317827  16:33 → 17:29 (seq 58)            door 17:35
      //   2317826  16:35 → 17:16 (seq 32)            door 17:22: earliest of those leaving later:
      //            backup
      //   2394502  16:40 → 17:21                     door 17:27
      //   2317828  17:01 → 17:42                     door 17:48
      // Live, WHITOMA1 departure → leave_at (departure − 6 min); pushes sent so far in brackets:
      //   15:55:31 (feed 15:55:02)  16:11:37 → leave_at 16:05:37, 10:06 away: nothing.
      //   15:56:01 (feed 15:55:32)  16:11:43 (+6:43) → leave_at 16:05:43, 9:42 away: heads-up [1].
      //             DELAHALL 16:46:00 → door 16:52.
      //   (to 16:03:01 leave_at stays within 1:20 of 16:05:43: nothing in the full capture)
      //   16:03:31 (feed 16:03:22)  16:18:46 (+13:46) → leave_at 16:12:46, moved 7:03: update [2].
      //             DELAHALL 16:57:38 → door 17:03:38. Backup 2317826: WHITOMA1 16:46:55, DELAHALL
      //             17:25:47 → door 17:31:47, 16.8 min after class: "17 min late".
      //   (to 16:08:31 leave_at at most 16:15:19, 2:33 from 16:12:46: nothing)
      //   16:09:01 (feed 16:08:32)  16:23:58 (+18:58) → leave_at 16:17:58, moved 5:12: update [3].
      //             DELAHALL 17:06:35 → door 17:12:35. Backup: 16:48:02, door 17:32:54: "18 min late".
      //   16:09:31 (feed 16:09:02)  2317824 CANCELED, first seen: wait one poll (a switch needs the
      //             trigger on two polls in a row; DECISIONS 2026-12-02).
      //   16:10:01 (feed 16:09:32)  still CANCELED. Live, the options timetabled to leave from
      //             15:40:01 on (Q38), none in time for class:
      //               2317825  16:33:16, DELAHALL 17:29:17 → door 17:35:17
      //               2317826  16:47:18, DELAHALL 17:26:10 → door 17:32:10 (the stored backup)
      //               2394502  16:40:30 (+0:30, "1 min late"), DELAHALL 17:22:02 → door 17:28:02
      //               2317827  16:55:12, DELAHALL 17:51:56 → door 17:57:56
      //               2317828  17:06:20, DELAHALL 17:45:12 → door 17:51:12
      //             Soonest to the door: 2394502, leave_at 16:34:30, 13.03 min after class: "14
      //             min late". The update would be the 4th push with "leave now" still to come, but
      //             a switch away from a cancelled bus is always sent (Q37), and does not use up a
      //             capped push, so 3 are still counted. The cancelled bus is named by the 4:23 the
      //             student was last told, not its timetabled 4:05 (Q36). New backup (timetable,
      //             leaving at or after 16:40:31): 2317828 17:01. (Before these answers the update
      //             was held by the cap; the student, last told to leave at 4:17, heard nothing
      //             until a "leave now" at 4:55 for another bus.)
      //   16:10:31 (feed 16:10:02)  2394502 16:43:59 (+3:59) → leave_at 16:37:59, moved 3:29: update,
      //             the 4th push with "leave now" still owed one: held (cap). DELAHALL 17:22:51 →
      //             door 17:28:51 ("14 min late"). Backup 2317828 17:06:50, DELAHALL 17:45:42 →
      //             door 17:51:42 ("37 min late").
      //   (to 16:22:31 leave_at 16:35:44 … 16:38:07, under 3 min from 16:37:59: nothing)
      //   16:22:31 (feed 16:22:03)  16:43:06 → leave_at 16:37:06: nothing.
      //   16:23:01 (feed 16:22:33)  16:40:00 (on time) → leave_at 16:34:00, moved 3:59: held (cap).
      //             DELAHALL 17:23:06 → door 17:29:06 ("15 min late"). Backup 17:06:41, DELAHALL
      //             17:48:41 → door 17:54:41 ("40 min late").
      //   (to 16:27:31 leave_at 16:34:00 … 16:36:50: nothing)
      //   16:27:31 (feed 16:27:13)  16:42:50 → leave_at 16:36:50, 2:50 from 16:34:00: nothing.
      //   16:28:01 (feed 16:27:43)  16:43:20 (+3:20) → leave_at 16:37:20, moved 3:20: held (cap).
      //             DELAHALL 17:25:37 → door 17:31:37 ("17 min late"). Backup 17:05:07, DELAHALL
      //             17:47:24 → door 17:53:24 ("39 min late").
      //   (to 16:36:31 leave_at 16:36:54 … 16:37:59, within 3 min and not yet reached: nothing)
      //   16:36:31 (feed 16:36:23)  16:42:55 → leave_at 16:36:55, 24 s away: nothing.
      //   16:37:01 (feed 16:36:53)  same, passed: leave now [4] (the kept push), bus in 5:54.
      //             DELAHALL 17:24:11 → door 17:30:11, 15.2 min after class: "(16 min late)"
      //             (Q33). Backup 2317828 17:03:20, DELAHALL 17:44:36 → door 17:50:36 ("36 min
      //             late").
      //   (to 16:45:31 leave_at 16:35:48 … 16:39:10, under 3 min from 16:36:55: nothing)
      //   16:45:31 (feed 16:45:13)  16:45:10 → leave_at 16:39:10, 2:15 from 16:36:55: nothing.
      //   16:46:01 (feed 16:45:43)  16:50:01 (+10:01) → leave_at 16:44:01, moved 7:06: update after
      //             "leave now" (Q35 wording), held (cap: 4 sent). DELAHALL 17:29:44 → door 17:35:44
      //             ("21 min late"). Backup 17:01:17, DELAHALL 17:44:08 → door 17:50:08 ("36 min
      //             late"). (A jump: in the 16:47:13 feed the bus has already left WHITOMA1.)
      //   16:46:31, 16:47:01  unchanged: nothing.
      //   16:47:31 (feed 16:47:13)  WHITOMA1 no longer listed for 2394502: done.
      const r = await run(
        '2026-12-02-cancel',
        { stopId: 'WHITOMA1', walkMin: 5 },
        DELAHALL,
        '17:15',
        [
          ['15:55:31', '15:56:01'],
          ['16:03:31', '16:03:31'],
          ['16:09:01', '16:10:31'],
          ['16:22:31', '16:23:01'],
          ['16:27:31', '16:28:01'],
          ['16:36:31', '16:37:01'],
          ['16:45:31', '16:47:31'],
        ],
      );
      expect(r.polls).toEqual([
        '15:55:31 15:55:02',
        '15:56:01 15:55:32',
        '16:03:31 16:03:22',
        '16:09:01 16:08:32',
        '16:09:31 16:09:02',
        '16:10:01 16:09:32',
        '16:10:31 16:10:02',
        '16:22:31 16:22:03',
        '16:23:01 16:22:33',
        '16:27:31 16:27:13',
        '16:28:01 16:27:43',
        '16:36:31 16:36:23',
        '16:37:01 16:36:53',
        '16:45:31 16:45:13',
        '16:46:01 16:45:43',
        '16:46:31 16:46:13',
        '16:47:01 16:46:43',
        '16:47:31 16:47:13',
      ]);
      expect(r.primary).toEqual(['13:2317824 WHITOMA1 16:05:00 → DELAHALL']);
      expect(r.backup).toEqual(['13:2317826 WHITOMA1 16:35:00 → DELAHALL']);
      expect(r.messages).toEqual([
        '20:56:01Z heads_up#0 sent | Leave in 10 min | Route 13 at 4:11 from White Oaks Mall Stop 2 · 7 min late · arrive NS 4:52',
        '21:03:31Z update#0 sent | Leave at 4:12 · 14 min late | Route 13 at 4:18 from White Oaks Mall Stop 2 · arrive NS 5:03 · backup 4:46 (17 min late)',
        '21:09:01Z update#1 sent | Leave at 4:17 · 19 min late | Route 13 at 4:23 from White Oaks Mall Stop 2 · arrive NS 5:12 · backup 4:48 (18 min late)',
        '21:10:01Z update#2 sent | Route 13 at 4:23 is cancelled · Leave at 4:34 | Take Route 13 at 4:40 from White Oaks Mall Stop 2 instead · 1 min late · arrive NS 5:28 (14 min late)',
        '21:10:31Z update#3 suppressed (cap) | Leave at 4:37 · 4 min late | Route 13 at 4:43 from White Oaks Mall Stop 2 · arrive NS 5:28 (14 min late) · backup 5:06 (37 min late)',
        '21:23:01Z update#4 suppressed (cap) | Leave at 4:34 · on time | Route 13 at 4:40 from White Oaks Mall Stop 2 · arrive NS 5:29 (15 min late) · backup 5:06 (40 min late)',
        '21:28:01Z update#5 suppressed (cap) | Leave at 4:37 · 3 min late | Route 13 at 4:43 from White Oaks Mall Stop 2 · arrive NS 5:31 (17 min late) · backup 5:05 (39 min late)',
        '21:37:01Z leave_now#0 sent | Leave now | Route 13 in 6 min from White Oaks Mall Stop 2 · arrive NS 5:30 (16 min late) · backup 5:03 (36 min late)',
        '21:46:01Z update#6 suppressed (cap) | Route 13 now at 4:50 · 10 min late | From White Oaks Mall Stop 2 · arrive NS 5:35 (21 min late) · backup 5:01 (36 min late)',
      ]);
      // Updates before "leave now" (including the switch to 4:40, a bus still to come) have no
      // "I missed it": nothing told the student to leave yet. The leave-now has it, and so does
      // the update after it (held here by the cap).
      expect(r.withMissed).toEqual(['leave_now#0', 'update#6']);
      expect(legs(r.watch?.primary)).toEqual(['13:2394502 WHITOMA1 16:40:00 → DELAHALL']);
      expect(legs(r.watch?.backup)).toEqual(['13:2317828 WHITOMA1 17:01:00 → DELAHALL']);
      expect(r.phase).toBe('DONE');
      // The uncapped switch did not use up the push kept for "leave now", which went out.
      expect(r.sent).toBe(4);
    },
  );
});

describe('replay of matched real snapshots, 2026-12-02: a timed wait (§4.1 item 4, §5.6)', () => {
  it('an untracked bus at a timed wait is the timetabled departure, not the arrival LTC copies, until a bus is named', async () => {
    // Fixture ltc/2026-12-02-layover: route 02, the seven snapshots with headers 17:03:23,
    // 17:03:53, 17:13:43, 17:14:13, 17:14:43, 17:15:13 and 17:15:43.
    //
    // Route 02 toward Natural Science (direction 1) from Argyle Mall NB (ARGYMAL2), a timed wait,
    // stop_times.txt (arrive / depart at ARGYMAL2, seq 17 → NATSCI, seq 59):
    //   2314258  17:16 / 17:24 → 18:15   door 18:18 (NATSCI walk 3): latest by 18:20: primary
    //   2314259  17:45 / 17:51 → 18:30   door 18:33: backup, 3 min after class
    // Until 17:15:43 LTC names no bus for 2314259 and lists ARGYMAL2 with departure 17:45:00 and
    // scheduled_time 17:45:00: the timetabled arrival, copied. That is no live data (live.ts), so
    // the backup is the timetable, 17:51. At 17:15:43 bus 3590 is named and ARGYMAL2 becomes
    // arrive 18:21:31, depart 18:24:31 with scheduled_time 17:51:00 (+33:31). No route 02 trip in
    // this capture is still untracked when its own heads-up is due (LTC names route 02 buses 30–80
    // min before they leave ARGYMAL2), so the untracked layover shows in the backup of the leave
    // now. Walk 9 puts that leave now before the backup's bus is named. The backup line
    // says its time is scheduled ("5:51 scheduled"; founder answer to OPEN_QUESTIONS Q39).
    //
    // Class 18:30, target 18:20. Primary 2314258 is tracked (bus 3682) throughout, walk 9:
    // leave_at = departure − 10 min.
    //   17:03:31 (feed 17:03:23)  ARGYMAL2 17:24:00 (scheduled 17:24:00) → leave_at 17:14:00,
    //             10:29 away: nothing.
    //   17:04:01 (feed 17:03:53)  same, 9:59 away: heads-up, on time; NATSCI 18:12:05 → door
    //             18:15:05.
    //   (to 17:13:31 the departure stays 17:24:00: nothing in the full capture)
    //   17:14:01 (feed 17:13:43)  17:24:12 → leave_at 17:14:12, not yet.
    //   17:14:31 (feed 17:14:13)  17:24:24 → leave_at 17:14:24, passed: leave now, bus in 9:53.
    //             Backup 2314259 untracked: 5:51, NATSCI 18:30 → door 18:33, "3 min late". Using
    //             LTC's departure as is would say 5:45.
    //   17:15:01 … 17:16:01  "Leave now" sent and the bus not yet gone: nothing more.
    const r = await run('2026-12-02-layover', { stopId: 'ARGYMAL2', walkMin: 9 }, NATSCI, '18:30', [
      ['17:03:31', '17:04:01'],
      ['17:14:01', '17:16:01'],
    ]);
    expect(r.polls).toEqual([
      '17:03:31 17:03:23',
      '17:04:01 17:03:53',
      '17:14:01 17:13:43',
      '17:14:31 17:14:13',
      '17:15:01 17:14:43',
      '17:15:31 17:15:13',
      '17:16:01 17:15:43',
    ]);
    expect(r.primary).toEqual(['02:2314258 ARGYMAL2 17:24:00 → NATSCI']);
    expect(r.backup).toEqual(['02:2314259 ARGYMAL2 17:51:00 → NATSCI']);
    expect(r.messages).toEqual([
      '22:04:01Z heads_up#0 sent | Leave in 10 min | Route 2 at 5:24 from Argyle Mall NB - Stop 2 · on time · arrive NS 6:15',
      '22:14:31Z leave_now#0 sent | Leave now | Route 2 in 10 min from Argyle Mall NB - Stop 2 · backup 5:51 scheduled (3 min late)',
    ]);
    expect(r.phase).toBe('LEAVE_SENT');

    // The raw feed, as described above.
    const raw = (hms: string) => {
      const trip = snapshotAt(r.snapshots, hms).feed.trips.find((t) => t.tripId === '2314259');
      const dep = trip?.stops.find(
        (s) => s.stopSequence === 17 && s.stopId === 'ARGYMAL2',
      )?.departure;
      if (trip === undefined || dep == null) throw new Error(`fixture changed: 2314259 at ${hms}`);
      return `${String(trip.hasVehicle)} ${clock(dep.time)} ${dep.scheduled === null ? '-' : clock(dep.scheduled)}`;
    };
    expect(raw('17:15:13')).toEqual('false 17:45:00 17:45:00');
    expect(raw('17:15:43')).toEqual('true 18:24:31 17:51:00');

    // What the app shows for the backup across the naming (the monitor's own forecast).
    const backupAt = (hms: string) => {
      if (r.planBackup === null) throw new Error('expected a backup');
      const f = forecast(r.planBackup, indexLive(snapshotAt(r.snapshots, hms).feed));
      return `${clock(f.departAt)} ${f.live ? 'live' : 'scheduled'} ${String(f.delaySecs)} door ${clock(f.doorArrivalAt)}`;
    };
    // NATSCI after the naming: 19:05:28 → door 19:08:28.
    expect(backupAt('17:15:13')).toBe('17:51:00 scheduled 0 door 18:33:00');
    expect(backupAt('17:15:43')).toBe('18:24:31 live 2011 door 19:08:28');
  });
});
