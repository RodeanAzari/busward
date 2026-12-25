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

// CLAUDE.md §5.6 "late" and "early" cases on matched real data from Wednesday 2026-12-02, cut
// from a capture of the whole LTC feed taken every ~30 s from 13:22 to 15:53 Toronto (EST =
// UTC−5). Static: the schedule in force from 2026-11-29; every trip_id below is in it. Commutes
// come from the real planner on the static timetable, as in production.
//
// Every expected value was worked out by hand from stop_times.txt and the raw snapshots,
// decoded with gtfs-realtime-bindings in a throwaway script (not this code). Times are Toronto
// time; alert text uses a 12-hour clock. leave_at = live departure − walk − 1 min (§5.3);
// heads-up when leave_at is ≤ 10 min away; an update when leave_at moves ≥ 3 min (§5.4).
// Campus stops are from data/campus/stand-in-stops.json.

const DAY = Temporal.PlainDate.from('2026-12-02');
const local = (hms: string) =>
  Temporal.ZonedDateTime.from(`2026-12-02T${hms}[America/Toronto]`).toInstant();
const clock = (i: Temporal.Instant) =>
  i.toZonedDateTimeISO('America/Toronto').toPlainTime().toString();

/** "13:2317816 WELLHOR1 14:19:13 → DELAHALL", one per leg. */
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
  from?: string,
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
  const polls = pollsFrom(await loadSnapshots(dir), from ? { from: local(from) } : {});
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
    /** Messages with the "I missed it" button (alert-text.ts offersMissed). */
    withMissed: r.messages
      .filter((m) => m.missedAction)
      .map((m) => `${m.kind}#${String(m.sequence)}`),
    phase: r.states.get('plan-1')?.phase,
    watch: r.watches.get('plan-1'),
  };
}

describe('replay of matched real snapshots, 2026-12-02 (§5.6)', () => {
  it('late 24 min, overtaken by the next bus: told to take the backup instead (§5.3)', async () => {
    // Fixture ltc/2026-12-02-late: route 02, seven snapshots with headers 14:45:42, 14:46:12,
    // 14:46:42, 14:47:12, 14:47:52, then thinned to 14:49:52 and 14:51:52 (nothing in this
    // commute turns on the ones left out). Polls every 30 s from 14:46:01 to 14:51:31, on the
    // same :01/:31 grid as a replay of the whole capture (which starts at 13:22:01), each holding
    // the newest feed at or before it.
    //
    // Class 15:25, target 15:15. Route 02 toward Natural Science at Dundas at Maitland WB
    // (DUNDMAI2), from stop_times.txt: 2314252 DUNDMAI2 14:38:07 (seq 39) → NATSCI 15:03
    // (seq 59), door 15:06 (NATSCI walk 3): planned. Backup 2314217 DUNDMAI2 14:53:07 (seq 33) →
    // NATSCI 15:18 (seq 53), door 15:21. Walk 4: leave_at = bus − 5 min.
    // Live, per feed (2314252 | 2314217, departure at DUNDMAI2 → arrival at NATSCI):
    //   14:45:42  15:01:03 → 15:20:54 | 14:52:18 → 15:14:46: leave_at 14:56:03, 10:02 away at
    //             the 14:46:01 poll: nothing yet
    //   14:46:12  15:01:31 (+23:24) → 15:21:22 | same: leave_at 14:56:31, 10:00 away at the
    //             14:46:31 poll: heads-up; door 15:24:22, still before class
    //   14:46:42  15:02:47 (+24:40) → 15:22:56 | 14:52:35 (−0:32) → 15:14:52. Door 15:25:56,
    //             after class start; the backup's door 15:17:52 is 8 min earlier and its leave_at
    //             14:47:35 is still ahead at the 14:47:01 poll: first seen, so wait one poll (a
    //             switch needs its trigger on two polls in a row; DECISIONS 2026-12-02).
    //   14:47:12  2314252 15:03:12 (+25:05) → 15:23:21, door 15:26:21, still after class |
    //             2314217 14:52:57 (−0:10) → 15:14:52, door 15:17:52, leave_at 14:47:57, ahead
    //             at the 14:47:31 poll: switch, with an update (the student was told about
    //             2314252). New backup (timetable): 2314253 15:08:07.
    //   14:47:52  2314217 14:52:55 → leave_at 14:47:55, passed at the 14:48:01 poll: leave now,
    //             bus in 4:54. Backup 2314253: DUNDMAI2 15:08:11, NATSCI 15:29:54 → door
    //             15:32:54, 7.9 min after class start.
    //   14:49:52  2314217 14:54:06 → leave_at 14:49:06, 1:11 from what was said: nothing more.
    // The 14:51:52 snapshot only bounds the polls (the last is 14:51:31). In the full capture
    // the 14:52:22 feed moves leave_at 3:03 later and an update follows "Leave now"; since the
    // founder's answer to OPEN_QUESTIONS Q35 it gives the bus's new time ("Route 2 now at …"),
    // not a leave time already past (monitor.test.ts, alert-text.test.ts).
    const r = await run(
      '2026-12-02-late',
      { stopId: 'DUNDMAI2', walkMin: 4 },
      { stopId: 'NATSCI', walkMin: 3 },
      '15:25',
      '14:46:01',
    );
    expect(r.primary).toEqual(['02:2314252 DUNDMAI2 14:38:07 → NATSCI']);
    expect(r.backup).toEqual(['02:2314217 DUNDMAI2 14:53:07 → NATSCI']);
    expect(r.messages).toEqual([
      '19:46:31Z heads_up#0 sent | Leave in 10 min | Route 2 at 3:01 from Dundas at Maitland WB · 23 min late · arrive NS 3:24',
      '19:47:31Z update#0 sent | Route 2 at 3:03 is running late · Leave at 2:47 | Take Route 2 at 2:52 from Dundas at Maitland WB instead · on time · arrive NS 3:17 (on time)',
      '19:48:01Z leave_now#0 sent | Leave now | Route 2 in 5 min from Dundas at Maitland WB · backup 3:08 (8 min late)',
    ]);
    // The switch after the heads-up names a bus not yet to leave for: no "I missed it" (§5.3).
    expect(r.withMissed).toEqual(['leave_now#0']);
    expect(r.polls.map((p) => clock(p.now))).toEqual(
      Array.from({ length: 12 }, (_, i) => clock(local('14:46:01').add({ seconds: 30 * i }))),
    );
    expect(legs(r.watch?.primary)).toEqual(['02:2314217 DUNDMAI2 14:53:07 → NATSCI']);
    expect(legs(r.watch?.backup)).toEqual(['02:2314253 DUNDMAI2 15:08:07 → NATSCI']);
    expect(r.phase).toBe('LEAVE_SENT');
  });

  it('early 4 min after the heads-up: one update moves the leave time earlier (§5.3, §5.4)', async () => {
    // Fixture ltc/2026-12-02-early: route 13, the nine snapshots with headers 14:00:02 to
    // 14:04:12. Polls every 30 s from 14:00:02 to 14:04:02 (the 14:03:32 poll repeats the
    // 14:03:02 feed; 14:04:12 falls after the last poll).
    //
    // Class 14:55, target 14:45. Planned: 2317816 (13) WELLHOR1 14:19:13 (seq 17) → DELAHALL
    // 14:38 (seq 32), door 14:44 (DELAHALL walk 6). Backup 2317817: WELLHOR1 14:34:13 (seq 43)
    // → DELAHALL 14:53 (seq 58), door 14:59.
    // Live departure of 2317816 at WELLHOR1, walk 6 (leave_at = bus − 7 min):
    //   14:01:02  14:18:18 → leave_at 14:11:18, 10:16 away: no heads-up yet
    //   14:01:32  14:18:30 (−0:43) → leave_at 14:11:30, 9:58 away: heads-up; DELAHALL 14:38:00
    //             (in every snapshot) → door 14:44:00
    //   14:02:02  14:17:54 → leave_at 14:10:54 (moved 0:36)
    //   14:02:32  14:15:43 → leave_at 14:08:43 (moved 2:47: under 3 min, held back)
    //   14:03:02  14:15:00 (−4:13) → leave_at 14:08:00 (moved 3:30): update. Backup then:
    //             WELLHOR1 14:40:03, DELAHALL 14:58:37 → door 15:04:37, 9.6 min after class.
    //   14:03:42  unchanged: nothing more.
    const r = await run(
      '2026-12-02-early',
      { stopId: 'WELLHOR1', walkMin: 6 },
      { stopId: 'DELAHALL', walkMin: 6 },
      '14:55',
    );
    expect(r.polls.map((p) => clock(p.now))).toEqual([
      '14:00:02',
      '14:00:32',
      '14:01:02',
      '14:01:32',
      '14:02:02',
      '14:02:32',
      '14:03:02',
      '14:03:32',
      '14:04:02',
    ]);
    expect(r.primary).toEqual(['13:2317816 WELLHOR1 14:19:13 → DELAHALL']);
    expect(r.backup).toEqual(['13:2317817 WELLHOR1 14:34:13 → DELAHALL']);
    expect(r.messages).toEqual([
      '19:01:32Z heads_up#0 sent | Leave in 10 min | Route 13 at 2:18 from Wellington at Horton Station NB · 1 min early · arrive NS 2:44',
      '19:03:02Z update#0 sent | Leave at 2:08 · 4 min early | Route 13 at 2:15 from Wellington at Horton Station NB · arrive NS 2:44 · backup 2:40 (10 min late)',
    ]);
    expect(r.phase).toBe('HEADS_UP_SENT');
  });
});
