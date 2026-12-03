import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ScheduleItem } from '@bustle/gtfs/day';
import { indexLive } from '@bustle/gtfs/live';
import { forecast, type WatchOption } from '@bustle/gtfs/monitor';
import { alternativeFinder, planDay } from '@bustle/gtfs/plan';
import type { StopWalk } from '@bustle/gtfs/search';
import { parseStaticZip } from '@bustle/gtfs/static';
import { indexFeed, timetableOn } from '@bustle/gtfs/timetable';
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
// leave_at is ≤ 10 min away; leave now once it has passed; an update when leave_at moves ≥ 3 min
// (§5.4); "too late" once leave_at is more than 1 min past; at most 4 pushes a commute, one kept
// for "leave now" until it is sent (§5.4); a timetable option is "leaving" at its departure − walk
// (search.ts). Campus stops are from data/campus/stand-in-stops.json.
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
    phase: r.states.get('plan-1')?.phase,
    watch: r.watches.get('plan-1'),
  };
}

describe('replay of matched real snapshots, 2026-12-02: cancelled trips (§5.6)', () => {
  // Fixture ltc/2026-12-02-cancel: route 13, the eleven snapshots with headers 15:55:02, 15:55:32,
  // 16:03:22, 16:08:32, 16:09:02, 16:44:13, 16:44:43, 16:50:23, 16:50:53, 16:54:03 and 16:54:33.
  //
  // Trip 2317824 (route 13 toward Masonville, direction 1), stop_times.txt: White Oaks Mall
  // WHITOMA1 16:05:00 (seq 1) … Wellington at Horton WELLHOR1 16:25:13 (seq 17) … Delaware Hall
  // DELAHALL 16:46:00 (seq 32). A bus (3571) is named from 14:52; the trip is never under way:
  // at 16:08:32 its first stop is still predicted at 16:23:58 (+18:58). LTC marks it CANCELED,
  // every stop SKIPPED, in the 16:09:02 feed. Class 17:15 (target 17:05) for both students.

  it('cancelled before the heads-up: quiet switch to the backup, then its heads-up as usual (§5.3)', async () => {
    // Home Wellington at Horton Station NB (WELLHOR1, walk 6), campus DELAHALL (walk 6).
    // Route 13 from WELLHOR1 to DELAHALL, stop_times.txt:
    //   2317824  16:25:13 (seq 17) → 16:46 (seq 32)   door 16:52: latest arriving by 17:05: primary
    //   2317825  16:40:13 (seq 43) → 17:01 (seq 58)   door 17:07: earliest of those leaving later:
    //            backup
    // Live, WELLHOR1 departure → leave_at (departure − 7 min):
    //   16:09:01 (feed 16:08:32)  2317824 16:44:19 → leave_at 16:37:19, 28:18 away: nothing yet.
    //             DELAHALL 17:06:35 → door 17:12:35, before class: no reason to switch.
    //   16:09:31 (feed 16:09:02)  2317824 CANCELED. Nothing has been said, so switch quietly
    //             (§5.3) to the backup 2317825: WELLHOR1 17:09:14 → leave_at 17:02:14. New backup
    //             (timetable, leaving at or after 17:09:15, i.e. departing ≥ 17:15:13): 2317828
    //             17:21:13 → 17:42 (2317827 leaves WELLHOR1 at 17:08:13, too early). 2317825's
    //             door 17:35:38 is after class, but 2317828's (live 17:22:26, DELAHALL 17:44:42,
    //             door 17:50:42) is later still: no switch. In the full capture nothing is sent
    //             between these polls and the next window.
    //   16:50:31 (feed 16:50:23)  2317825 17:07:35 → leave_at 17:00:35, 10:04 away: nothing.
    //   16:51:01 (feed 16:50:53)  2317825 17:07:21 (+27:08) → leave_at 17:00:21, 9:20 away:
    //             heads-up, "Leave in 9 min". DELAHALL 17:28:25 → door 17:34:25, 19 min after class,
    //             which the heads-up does not say (OPEN_QUESTIONS Q33).
    // At the cancellation, two other buses would have got the student there sooner: 2394502
    // (timetable 17:00:13, live 16:57:53, door 17:28:02) and 2317826 (timetable 16:55:13, live
    // 17:04:06, door 17:32:22); the stored backup is promoted as planned (OPEN_QUESTIONS Q38).
    const r = await run(
      '2026-12-02-cancel',
      { stopId: 'WELLHOR1', walkMin: 6 },
      DELAHALL,
      '17:15',
      [
        ['16:09:01', '16:10:01'],
        ['16:50:31', '16:51:01'],
      ],
    );
    expect(r.polls).toEqual([
      '16:09:01 16:08:32',
      '16:09:31 16:09:02',
      '16:10:01 16:09:32',
      '16:50:31 16:50:23',
      '16:51:01 16:50:53',
    ]);
    expect(r.primary).toEqual(['13:2317824 WELLHOR1 16:25:13 → DELAHALL']);
    expect(r.backup).toEqual(['13:2317825 WELLHOR1 16:40:13 → DELAHALL']);
    expect(r.messages).toEqual([
      '21:51:01Z heads_up#0 sent | Leave in 9 min | Route 13 at 5:07 from Wellington at Horton Station NB · 27 min late · arrive NS 5:34',
    ]);
    expect(legs(r.watch?.primary)).toEqual(['13:2317825 WELLHOR1 16:40:13 → DELAHALL']);
    expect(legs(r.watch?.backup)).toEqual(['13:2317828 WELLHOR1 17:21:13 → DELAHALL']);
    expect(r.phase).toBe('HEADS_UP_SENT');
  });

  it('cancelled after the heads-up: the update is held by the per-commute cap (§5.3, §5.4)', async () => {
    // Home White Oaks Mall Stop 2 (WHITOMA1, walk 5), campus DELAHALL (walk 6).
    // Route 13 from WHITOMA1 to DELAHALL, stop_times.txt:
    //   2317824  16:05 (seq 1) → 16:46 (seq 32)    door 16:52: primary
    //   2317825  16:05 (seq 1) → 17:01 (seq 58)    leaves no later than the primary: not a backup
    //   2317827  16:33 → 17:29 (seq 58)            door 17:35
    //   2317826  16:35 → 17:16 (seq 32)            door 17:22: earliest of those leaving later:
    //            backup
    //   2394502  16:40 → 17:21                     door 17:27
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
    //   16:10:01 (feed 16:09:32)  still CANCELED: switch to 2317826, WHITOMA1 16:47:18 (+12:18),
    //             leave_at 16:41:18, DELAHALL 17:26:10 → door 17:32:10 ("18 min late"). The
    //             update would be the 4th push with "leave now" still to come, so it is held
    //             (cap): the student, last told to leave at 4:17 for a cancelled bus, hears
    //             nothing (OPEN_QUESTIONS Q37). The cancelled bus is named by its timetabled 4:05
    //             (Q36). New backup (timetable, leaving at or after 16:47:31): 2317828 17:01.
    //   (to 16:44:01 leave_at 16:39:04 … 16:44:28, under 3 min from 16:41:30: nothing)
    //   16:44:31 (feed 16:44:13)  2317826 16:50:35 → leave_at 16:44:35, moved 3:05: update, held
    //             (cap). Door 17:36:18. Backup 2317828 17:01:00, DELAHALL 17:44:08 → 17:50:08.
    //   16:45:01 (feed 16:44:43)  2317826 16:49:55 → leave_at 16:43:55, 1:06 past: too late (the
    //             leave-now never went out: 4 s short at 16:44:31; Q32), first seen.
    //   16:45:31 (feed 16:45:13)  unchanged, 1:36 past: confirmed. Switch to 2317828, 17:01:07
    //             (+0:07, "on time"), leave_at 16:55:07, door 17:50:08; update held (cap). New
    //             backup (timetable, leaving at or after 17:01:08): 2317830 17:31.
    //   16:54:31 (feed 16:54:03)  2317828 17:01:00 → leave_at 16:55:00, not yet: nothing.
    //   16:55:01 (feed 16:54:33)  leave_at 16:55:00 passed: leave now [4] (the kept push), bus in
    //             5:59. Backup 2317830: WHITOMA1 17:37:02, DELAHALL 18:18:08 → door 18:24:08,
    //             69.1 min after class: "70 min late".
    const r = await run(
      '2026-12-02-cancel',
      { stopId: 'WHITOMA1', walkMin: 5 },
      DELAHALL,
      '17:15',
      [
        ['15:55:31', '15:56:01'],
        ['16:03:31', '16:03:31'],
        ['16:09:01', '16:10:01'],
        ['16:44:31', '16:45:31'],
        ['16:54:31', '16:55:01'],
      ],
    );
    expect(r.polls).toEqual([
      '15:55:31 15:55:02',
      '15:56:01 15:55:32',
      '16:03:31 16:03:22',
      '16:09:01 16:08:32',
      '16:09:31 16:09:02',
      '16:10:01 16:09:32',
      '16:44:31 16:44:13',
      '16:45:01 16:44:43',
      '16:45:31 16:45:13',
      '16:54:31 16:54:03',
      '16:55:01 16:54:33',
    ]);
    expect(r.primary).toEqual(['13:2317824 WHITOMA1 16:05:00 → DELAHALL']);
    expect(r.backup).toEqual(['13:2317826 WHITOMA1 16:35:00 → DELAHALL']);
    expect(r.messages).toEqual([
      '20:56:01Z heads_up#0 sent | Leave in 10 min | Route 13 at 4:11 from White Oaks Mall Stop 2 · 7 min late · arrive NS 4:52',
      '21:03:31Z update#0 sent | Leave at 4:12 · 14 min late | Route 13 at 4:18 from White Oaks Mall Stop 2 · arrive NS 5:03 · backup 4:46 (17 min late)',
      '21:09:01Z update#1 sent | Leave at 4:17 · 19 min late | Route 13 at 4:23 from White Oaks Mall Stop 2 · arrive NS 5:12 · backup 4:48 (18 min late)',
      '21:10:01Z update#2 suppressed (cap) | Route 13 at 4:05 is cancelled · Leave at 4:41 | Take Route 13 at 4:47 from White Oaks Mall Stop 2 instead · 12 min late · arrive NS 5:32 (18 min late)',
      '21:44:31Z update#3 suppressed (cap) | Leave at 4:44 · 16 min late | Route 13 at 4:50 from White Oaks Mall Stop 2 · arrive NS 5:36 · backup 5:01 (36 min late)',
      '21:45:31Z update#4 suppressed (cap) | Too late for Route 13 at 4:49 · Leave at 4:55 | Take Route 13 at 5:01 from White Oaks Mall Stop 2 instead · on time · arrive NS 5:50 (36 min late)',
      '21:55:01Z leave_now#0 sent | Leave now | Route 13 in 6 min from White Oaks Mall Stop 2 · backup 5:37 (70 min late)',
    ]);
    expect(legs(r.watch?.primary)).toEqual(['13:2317828 WHITOMA1 17:01:00 → DELAHALL']);
    expect(legs(r.watch?.backup)).toEqual(['13:2317830 WHITOMA1 17:31:00 → DELAHALL']);
    expect(r.phase).toBe('LEAVE_SENT');
  });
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
    // now. Walk 9 puts that leave now before the backup's bus is named. The backup line does not
    // say its time is scheduled (OPEN_QUESTIONS Q39).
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
      '22:14:31Z leave_now#0 sent | Leave now | Route 2 in 10 min from Argyle Mall NB - Stop 2 · backup 5:51 (3 min late)',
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
