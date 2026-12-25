import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ScheduleItem } from '@busward/gtfs/day';
import type { WatchOption } from '@busward/gtfs/monitor';
import { alternativeFinder, planDay } from '@busward/gtfs/plan';
import type { StopWalk } from '@busward/gtfs/search';
import { parseStaticZip } from '@busward/gtfs/static';
import { indexFeed, timetableOn, type Timetable } from '@busward/gtfs/timetable';
import { namesFrom } from './monitor-loop.ts';
import { formatMessage, loadSnapshots, pollsFrom, replay, type Poll } from './replay.ts';

// CLAUDE.md §5.6 replay cases on matched data: fixture ltc/2026-11-30 (routes 02 and 13), ten
// Trip Updates snapshots from Monday 2026-11-30 whose trip_ids match its static zip (the schedule
// in force from 2026-11-29). Commutes come from the planner on the static timetable, as in
// production, so a bus is late or early against our own timetable. Headers run every 30 s from
// 23:47:14Z to 23:52:14Z (18:47:14 to 18:52:14 Toronto, EST = UTC−5), except that 23:51:14 is
// missing: that poll repeats the 23:50:44 feed. Eleven polls.
//
// Every expected value was worked out by hand from stop_times.txt and the snapshots, decoded with
// gtfs-realtime-bindings in a throwaway script (not this code). Times below are Toronto time.
// leave_at = live departure − walk − 1 min (§5.3); heads-up when leave_at is ≤ 10 min away.
// Campus stops are from data/campus/stand-in-stops.json: NATSCI walk 3, DELAHALL walk 6.

const SET = new URL('../../../../data/fixtures/ltc/2026-11-30', import.meta.url).pathname;
const DAY = Temporal.PlainDate.from('2026-11-30');
const local = (hms: string) =>
  Temporal.ZonedDateTime.from(`2026-11-30T${hms}[America/Toronto]`).toInstant();
const clock = (i: Temporal.Instant) =>
  i.toZonedDateTimeISO('America/Toronto').toPlainTime().toString();
const NATSCI: StopWalk = { stopId: 'NATSCI', walkMin: 3 };
const DELAHALL: StopWalk = { stopId: 'DELAHALL', walkMin: 6 };

let tt: Timetable;
let polls: Poll[];

beforeAll(async () => {
  tt = timetableOn(
    indexFeed(parseStaticZip(new Uint8Array(readFileSync(join(SET, 'static.zip'))))),
    DAY,
  );
  polls = pollsFrom(await loadSnapshots(SET));
});

/** "02:2314225 DUNDADE2 18:53:00 → NATSCI", one per leg. */
const legs = (o: WatchOption | null | undefined) =>
  o?.legs.map(
    (l) => `${l.routeId}:${l.tripId} ${l.fromStopId} ${clock(l.departAt)} → ${l.toStopId}`,
  );

/** Plan one class (building NS) from `home` with the real planner, then replay the snapshots. */
function run(home: StopWalk, campus: StopWalk, classStart: string, headsUpMin = 10) {
  const startSecs = Temporal.PlainTime.from(classStart).since('00:00').total('seconds');
  const item: ScheduleItem = {
    id: 'c',
    buildingCode: 'NS',
    weekdays: [1],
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
  const watch = {
    primary: plan.primary,
    backup: plan.backup?.option ?? null,
    classStartAt: local(classStart),
  };
  const r = replay({
    polls,
    commutes: [{ id: 'plan-1', watch, headsUpMin, quietHours: null, building: 'NS' }],
    names: namesFrom(tt.index),
    // As the monitor loop does: re-plan from the same timetable when a bus stops working.
    findAlternative: alternativeFinder(tt, [home], [campus]),
  });
  return {
    primary: legs(plan.primary),
    backup: legs(plan.backup?.option),
    messages: r.messages.map(formatMessage),
    phase: r.states.get('plan-1')?.phase,
    watch: r.watches.get('plan-1'),
  };
}

describe('replay of matched real snapshots against planned commutes (§5.6)', () => {
  it('on time: heads-up, then leave now at the timetabled departure − walk − 1 min', () => {
    // Class 19:40, target 19:30. Planned: 2314261 (02) DUNDADE2 19:03 → NATSCI 19:27, door 19:30.
    // Live departure 19:03:00 in every snapshot; NATSCI 19:25:21 → door 19:28:21. Walk 10:
    // leave_at 18:52:00, 4:46 away at the first poll; leave now at the 18:52:14 poll, 10:46
    // before the bus. Backup 2314226 at that poll: DUNDADE2 19:26:10, NATSCI 19:52:55 → door
    // 19:55:55, 15.9 min after class start.
    const r = run({ stopId: 'DUNDADE2', walkMin: 10 }, NATSCI, '19:40');
    expect(r.primary).toEqual(['02:2314261 DUNDADE2 19:03:00 → NATSCI']);
    expect(r.backup).toEqual(['02:2314226 DUNDADE2 19:18:00 → NATSCI']);
    expect(r.messages).toEqual([
      '23:47:14Z heads_up#0 sent | Leave in 5 min | Route 2 at 7:03 from Dundas at Adelaide WB · on time · arrive NS 7:28',
      '23:52:14Z leave_now#0 sent | Leave now | Route 2 in 11 min from Dundas at Adelaide WB · backup 7:26 (16 min late)',
    ]);
    expect(r.phase).toBe('LEAVE_SENT');
  });

  it('late 3½ min: leave now waits for the late bus instead of the timetable', () => {
    // Class 19:30, target 19:20. Planned: 2314225 (02) DUNDADE2 18:53 → NATSCI 19:17, door 19:20.
    // Live at DUNDADE2, per poll: +3:25 ×3, +3:49 ×3, +3:30, +3:37 ×2 (the 18:51:14 poll repeats
    // the 18:50:44 feed), +3:28, +3:50. Walk 4: leave_at 18:48:00 by the timetable, live
    // 18:51:25 at first (heads-up, 4:11 away; NATSCI 19:22:18 → door 19:25:18), never moving
    // 3 min. Leave now when leave_at (18:51:28) has passed: the 18:51:44 poll, bus at 18:56:28.
    // Backup 2314261: DUNDADE2 19:03:00, NATSCI 19:25:24 → door 19:28:24, before class.
    const r = run({ stopId: 'DUNDADE2', walkMin: 4 }, NATSCI, '19:30');
    expect(r.primary).toEqual(['02:2314225 DUNDADE2 18:53:00 → NATSCI']);
    expect(r.messages).toEqual([
      '23:47:14Z heads_up#0 sent | Leave in 4 min | Route 2 at 6:56 from Dundas at Adelaide WB · 3 min late · arrive NS 7:25',
      '23:51:44Z leave_now#0 sent | Leave now | Route 2 in 5 min from Dundas at Adelaide WB · backup 7:03 (on time)',
    ]);
  });

  it('late 8 min: no leave now at the timetabled leave time; the heads-up says how late', () => {
    // Same bus further on: 2314225 QUEERIC1 19:00 (seq 38), live 19:07:35 to 19:07:59 (+7:35 to
    // +7:59). Walk 10: leave_at 18:49:00 by the timetable, live 18:56:35 (9:21 away at the first
    // poll), moving at most 24 s, so no update and no leave now inside the capture.
    const r = run({ stopId: 'QUEERIC1', walkMin: 10 }, NATSCI, '19:30');
    expect(r.primary).toEqual(['02:2314225 QUEERIC1 19:00:00 → NATSCI']);
    expect(r.messages).toEqual([
      '23:47:14Z heads_up#0 sent | Leave in 9 min | Route 2 at 7:07 from Queens at Richmond 1 WB · 8 min late · arrive NS 7:25',
    ]);
    expect(r.phase).toBe('HEADS_UP_SENT');
  });

  it('late 16 min with the next bus bunched behind it: stays on the late bus (§5.3)', () => {
    // Class 19:40, target 19:30. Planned: 2317834 (13) WELLCHES 19:00:07 → DELAHALL 19:23, door
    // 19:29; backup 2317838 WELLCHES 19:15:07 → DELAHALL 19:38, door 19:44. Live, 2317834 leaves
    // WELLCHES 19:15:17 to 19:16:30 (+15:10 to +16:23) and reaches DELAHALL 19:36:14 to 19:37:28:
    // door 19:42:14 to 19:43:28, after class start. The backup leaves about when it does
    // (19:16:50, then 19:15:13) but is predicted at DELAHALL 19:38:00 (door 19:44:00): never
    // earlier, so no switch. Heads-up 30 min (a valid setting) so it falls in the capture:
    // leave_at 19:10:50 is 23:36 away; it then moves at most 40 s. The arrival is 2:14 after
    // class start, so the heads-up says "(3 min late)", rounded up as the backup line does
    // (founder answer to OPEN_QUESTIONS Q33, 2026-12-03).
    const r = run({ stopId: 'WELLCHES', walkMin: 4 }, DELAHALL, '19:40', 30);
    expect(r.primary).toEqual(['13:2317834 WELLCHES 19:00:07 → DELAHALL']);
    expect(r.backup).toEqual(['13:2317838 WELLCHES 19:15:07 → DELAHALL']);
    expect(r.messages).toEqual([
      '23:47:14Z heads_up#0 sent | Leave in 24 min | Route 13 at 7:15 from Wellington at Chester NB · 16 min late · arrive NS 7:42 (3 min late)',
    ]);
    expect(r.watch?.primary.legs[0]?.tripId).toBe('2317834');
  });

  it('early 1½ min: leave now comes earlier than the timetable says (§5.3)', () => {
    // Class 19:40, target 19:30. Planned: 2314261 (02) DUNDQUE2 19:00:12 → NATSCI 19:27, door
    // 19:30. Live at DUNDQUE2: 18:59:26 (−0:46) ×2, 18:58:31 (−1:41) ×2, then 18:58:35 (−1:37).
    // Walk 7: leave_at 18:52:12 by the timetable; live 18:51:26 (heads-up, 4:12 away; NATSCI
    // 19:25:21 → door 19:28:21), 18:50:31 (moved 55 s: no update), 18:50:35. Leave now at the
    // 18:50:44 poll, not 18:52:14. Backup 2314226 then: DUNDQUE2 19:22:41, NATSCI 19:53:16 →
    // door 19:56:16, 16.3 min after class start.
    const r = run({ stopId: 'DUNDQUE2', walkMin: 7 }, NATSCI, '19:40');
    expect(r.primary).toEqual(['02:2314261 DUNDQUE2 19:00:12 → NATSCI']);
    expect(r.messages).toEqual([
      '23:47:14Z heads_up#0 sent | Leave in 4 min | Route 2 at 6:59 from Dundas at Quebec WB · 1 min early · arrive NS 7:28',
      '23:50:44Z leave_now#0 sent | Leave now | Route 2 in 8 min from Dundas at Quebec WB · backup 7:22 (17 min late)',
    ]);
  });

  it('home stop skipped by a detour on every bus: one "no bus" message, then nothing', () => {
    // DUNDWEL2 (Dundas at Wellington WB) is SKIPPED in every snapshot on every route 02 trip
    // that serves it: 2314225 (18:57), 2314261 (19:07), 2314226 (19:22), 2314262 (19:37), ….
    // Planned (timetable): 2314225 → NATSCI 19:17, backup 2314261. At the first poll the primary
    // is broken; at the second (a switch needs two polls in a row; DECISIONS 2026-12-02) the
    // backup and every alternative tried are skipped too, or already gone. Nothing gets there,
    // and the student has heard nothing yet: no_route (§5.3).
    const r = run({ stopId: 'DUNDWEL2', walkMin: 4 }, NATSCI, '19:30');
    expect(r.primary).toEqual(['02:2314225 DUNDWEL2 18:57:00 → NATSCI']);
    expect(r.backup).toEqual(['02:2314261 DUNDWEL2 19:07:00 → NATSCI']);
    expect(r.messages).toEqual([
      '23:47:44Z no_route#0 sent | No bus gets you there on time | Route 2 at 6:57: stop skipped. Open the app for options.',
    ]);
    expect(r.phase).toBe('EXPIRED');
  });

  it('transfer missed before any alert: quiet switch to the backup; leave now when its leave time passes between two polls', () => {
    // Class 19:15, target 19:05. Planned: 2317767 (13) RICHDUF2 18:33:01 → RICHQUE2 18:34, then
    // 2314260 (02) QUEERIC1 18:45 → NATSCI 19:02, door 19:05. Backup: 2317763 RICHDUF2 18:53:01
    // → RICHQUE2 18:54, then 2314225 QUEERIC1 19:00 → NATSCI 19:17, door 19:20.
    // First poll: 2317767 is 16½ min late (RICHDUF2 18:49:41, RICHQUE2 18:50:10) and 2314260 is
    // 4½ min late (QUEERIC1 18:49:23): 47 s before the feeder arrives, under the 4 min minimum.
    // Walk 1, so the late feeder itself is still catchable (leave_at 18:47:41): only the broken
    // transfer moves the commute, on the second poll (18:47:44; a switch needs its trigger on two
    // polls in a row, DECISIONS 2026-12-02), where the transfer is still broken. A broken bus is
    // replaced by the viable option reaching the door soonest on live times (Q38): the backup,
    // door 19:25:18; the same feeder with the later 2314261 (QUEERIC1 19:10:27, NATSCI 19:25:21)
    // gets there 3 min later. The replay starts with nothing said, so the switch is quiet (§5.3)
    // and the backup gets its own alerts: RICHDUF2 18:54:03 (+1:02), NATSCI 19:22:18 → door
    // 19:25:18, 10:18 after class start ("(11 min late)", Q33); leave_at 18:52:03, 4:19 away at
    // 18:47:44: heads-up "Leave in 4 min". Its departure then moves between 18:52:13 and 18:54:03
    // (never 3 min from what was said), keeping leave_at just ahead of the clock, until the last
    // feed jumps it 40 s earlier: bus 18:53:12, leave_at 18:51:12, 62 s past at 18:52:14. It
    // passed since the last poll and is within one poll interval plus the margin (90 s), so the
    // student still gets "Leave now" rather than nothing (founder answer to Q32, 2026-12-03):
    // the bus in 58 s ("in 1 min"); 2314225 at NATSCI 19:22:42 → door 19:25:42 ("11 min late").
    // Backup 2317768 RICHDUF2 19:13:53 then 2314226 NATSCI 19:52:55 → door 19:55:55, 40.9 min
    // after class: "41 min late", live. (Before Q32 this poll was a first sighting of "too
    // late": no alert at all.)
    const r = run({ stopId: 'RICHDUF2', walkMin: 1 }, NATSCI, '19:15');
    expect(r.primary).toEqual([
      '13:2317767 RICHDUF2 18:33:01 → RICHQUE2',
      '02:2314260 QUEERIC1 18:45:00 → NATSCI',
    ]);
    expect(r.backup).toEqual([
      '13:2317763 RICHDUF2 18:53:01 → RICHQUE2',
      '02:2314225 QUEERIC1 19:00:00 → NATSCI',
    ]);
    expect(r.messages).toEqual([
      '23:47:44Z heads_up#0 sent | Leave in 4 min | Route 13 at 6:54 from Richmond at Dufferin SB · 1 min late · arrive NS 7:25 (11 min late)',
      '23:52:14Z leave_now#0 sent | Leave now | Route 13 in 1 min from Richmond at Dufferin SB · arrive NS 7:25 (11 min late) · backup 7:13 (41 min late)',
    ]);
    expect(legs(r.watch?.primary)).toEqual([
      '13:2317763 RICHDUF2 18:53:01 → RICHQUE2',
      '02:2314225 QUEERIC1 19:00:00 → NATSCI',
    ]);
    expect(r.phase).toBe('LEAVE_SENT');
  });
});
