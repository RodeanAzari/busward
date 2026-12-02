import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { indexLive } from '@bustle/gtfs/live';
import type { WatchOption } from '@bustle/gtfs/monitor';
import { parseStaticZip } from '@bustle/gtfs/static';
import { indexFeed, type FeedIndex } from '@bustle/gtfs/timetable';
import { serviceTimeToInstant } from '@bustle/shared';
import { namesFrom } from './monitor-loop.ts';
import {
  formatMessage,
  liveAt,
  loadSnapshots,
  optionFromFeed,
  pollsFrom,
  replay,
  type Poll,
  type ReplayCommute,
  type ReplayMessage,
  type Snapshot,
} from './replay.ts';

// Real LTC captures, data/fixtures/ltc/2026-11-25: ten Trip Updates snapshots with headers every
// 30 s from 00:33:30Z to 00:38:00Z on 2026-11-26 (19:33:30 to 19:38:00 Toronto, EST = UTC−5),
// service date 2026-11-25. Its static.zip is the schedule from 2026-11-29, so no live trip_id
// matches it: the commutes below are timed by LTC's own scheduled_time in the capture
// (optionFromFeed), except the "no matching static" case, which uses the static zip on purpose.
const SET = new URL('../../../../data/fixtures/ltc/2026-11-25', import.meta.url).pathname;
const at = (hms: string) => Temporal.Instant.from(`2026-11-26T${hms}Z`);
const SERVICE_DATE = Temporal.PlainDate.from('2026-11-25');

let snapshots: Snapshot[];
let index: FeedIndex;

beforeAll(async () => {
  snapshots = await loadSnapshots(SET);
  index = indexFeed(parseStaticZip(new Uint8Array(readFileSync(join(SET, 'static.zip')))));
});

const names = () => namesFrom(index);
const hms = (i: Temporal.Instant) => i.toString().slice(11, 19);
/** "00:33:30 heads_up#0 Leave in 3 min", the shape most assertions compare. */
const brief = (m: ReplayMessage) =>
  `${hms(m.at)} ${m.kind}#${String(m.sequence)} ${m.status} ${m.title}`;
const delivered = (ms: readonly ReplayMessage[]) => ms.filter((m) => m.status === 'sent');

function commute(primary: WatchOption, classStartAt: Temporal.Instant): ReplayCommute {
  return {
    id: 'plan-1',
    watch: { primary, backup: null, classStartAt },
    headsUpMin: 10,
    quietHours: null,
    building: 'NS',
  };
}
const option = (tripId: string, fromStopId: string, toStopId: string, walkMin = 4) =>
  optionFromFeed(snapshots, { tripId, fromStopId, toStopId, walkMin, campusWalkMin: 5 });

describe('loadSnapshots', () => {
  it('reads a fixture set (via its rt/ folder) in stamp order, all ten decoded', async () => {
    expect(snapshots.map((s) => s.name)).toEqual([
      '2026-11-26T00-33-41Z',
      '2026-11-26T00-34-11Z',
      '2026-11-26T00-34-43Z',
      '2026-11-26T00-35-13Z',
      '2026-11-26T00-35-44Z',
      '2026-11-26T00-36-14Z',
      '2026-11-26T00-36-44Z',
      '2026-11-26T00-37-15Z',
      '2026-11-26T00-37-45Z',
      '2026-11-26T00-38-16Z',
    ]);
    expect(snapshots.map((s) => hms(s.feed.timestamp))).toEqual([
      '00:33:30',
      '00:34:00',
      '00:34:30',
      '00:35:00',
      '00:35:30',
      '00:36:00',
      '00:36:30',
      '00:37:00',
      '00:37:30',
      '00:38:00',
    ]);
    // A capture folder of snapshots (data/captures/rt) reads the same.
    expect((await loadSnapshots(join(SET, 'rt'))).map((s) => s.name)).toEqual(
      snapshots.map((s) => s.name),
    );
  });

  it('fails loudly on a folder with no snapshots, or one that does not exist', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'replay-'));
    try {
      await expect(loadSnapshots(empty)).rejects.toThrow(/no snapshot folders/);
    } finally {
      await rm(empty, { recursive: true });
    }
    await expect(loadSnapshots(join(SET, 'missing'))).rejects.toThrow(/ENOENT/);
  });
});

describe('pollsFrom', () => {
  it('polls every 30 s from the first header to the last, each with its own snapshot', () => {
    const polls = pollsFrom(snapshots);
    expect(polls).toHaveLength(10);
    expect(polls.map((p) => [hms(p.now), p.snapshot?.name])).toEqual(
      snapshots.map((s) => [hms(s.feed.timestamp), s.name]),
    );
  });

  it('orders snapshots by header time, not by the order given', () => {
    const shuffled = [...snapshots].reverse();
    expect(pollsFrom(shuffled).map((p) => p.snapshot?.name)).toEqual(snapshots.map((s) => s.name));
  });

  it('a missing snapshot repeats the previous feed (a 304); before the first, there is none', () => {
    const gappy = snapshots.filter((_, i) => i !== 4);
    const polls = pollsFrom(gappy, { from: at('00:33:00') });
    expect(polls[0]?.snapshot).toBeNull();
    // 00:35:30 had no new feed: the 00:35:00 one is still held.
    expect(polls.find((p) => hms(p.now) === '00:35:30')?.snapshot?.name).toBe(
      '2026-11-26T00-35-13Z',
    );
  });

  it('after the last snapshot the feed is live up to 120 s old, then stale (§4.1, §5.5)', () => {
    // Route 10 trip 2388024 stop 7 (Wonderland at Fanshawe) is predicted in every snapshot.
    const probe = (p: Poll) => liveAt(p, indexLive).at('2388024', SERVICE_DATE, 7, 'WONDFAN2').kind;
    const polls = pollsFrom(snapshots, { until: at('00:41:00') });
    const kinds = polls.map((p) => `${hms(p.now)} ${probe(p)}`);
    // Last header 00:38:00: 120 s old at 00:40:00 is still fresh; 150 s at 00:40:30 is not.
    expect(kinds.slice(-3)).toEqual(['00:40:00 predicted', '00:40:30 none', '00:41:00 none']);
    expect(probe({ now: at('00:33:30'), snapshot: null })).toBe('none');
  });

  it('refuses nonsense: no snapshots, a zero step, more than a day of polls', () => {
    expect(() => pollsFrom([])).toThrow(/no snapshots/);
    expect(() => pollsFrom(snapshots, { everySecs: 0 })).toThrow(/everySecs/);
    expect(() => pollsFrom(snapshots, { until: at('00:33:30').add({ hours: 25 }) })).toThrow(
      /24 hours/,
    );
  });
});

describe('optionFromFeed', () => {
  it('takes stops, sequences and LTC scheduled_time from the capture', () => {
    // Snapshot 1, trip 2388024: stop 7 WONDFAN2 scheduled 00:41:00, stop 10 WONDBLAC 00:42:55.
    const o = option('2388024', 'WONDFAN2', 'WONDBLAC');
    expect(o).toEqual({
      legs: [
        {
          tripId: '2388024',
          routeId: '10',
          serviceDate: SERVICE_DATE,
          fromStopId: 'WONDFAN2',
          toStopId: 'WONDBLAC',
          fromSeq: 7,
          toSeq: 10,
          departAt: at('00:41:00'),
          arriveAt: at('00:42:55'),
        },
      ],
      from: { stopId: 'WONDFAN2', walkMin: 4 },
      to: { stopId: 'WONDBLAC', walkMin: 5 },
    });
  });

  it('refuses a cancelled trip (no scheduled times), stops out of order, an unknown trip', () => {
    expect(() => option('2390521', 'BYBAGRIF', 'BYBABELV')).toThrow(/scheduled times/);
    expect(() => option('2388024', 'WONDBLAC', 'WONDFAN2')).toThrow(/no snapshot has trip/);
    expect(() => option('nope', 'WONDFAN2', 'WONDBLAC')).toThrow(/no snapshot has trip/);
  });
});

describe('replay of real snapshots through the monitor', () => {
  it('on time: heads-up, leave now at departure − walk − 1 min, done 5 min after it', () => {
    // Trip 2388024 (Route 10) is predicted at its scheduled 7:41:00 in every snapshot.
    // leave_at = 7:41 − 4 − 1 = 7:36 (00:36:00Z). Heads-up at the first poll (2.5 min before
    // leave_at, inside the 10 min heads-up window). Done after 7:46:00 with no sign of the bus.
    const c = commute(option('2388024', 'WONDFAN2', 'WONDBLAC'), at('00:55:00'));
    const r = replay({
      polls: pollsFrom(snapshots, { until: at('00:47:00') }),
      commutes: [c],
      names: names(),
    });
    expect(r.messages.map(formatMessage)).toEqual([
      '00:33:30Z heads_up#0 sent | Leave in 3 min | Route 10 at 7:41 from Wonderland at Fanshawe Park Rd SB · on time · arrive NS 7:47',
      '00:36:00Z leave_now#0 sent | Leave now | Route 10 in 5 min from Wonderland at Fanshawe Park Rd SB',
    ]);
    expect(r.messages[1]?.urgent).toBe(true);
    expect(r.states.get('plan-1')?.phase).toBe('DONE');
  });

  it('late bus: the alerts follow the prediction, and the commute ends when the bus has gone', () => {
    // Trip 2386523 (Route 4) at Exeter at Sholto (stop 4), scheduled 7:33:18, predicted 7:40:38
    // then 7:40:23 by 00:34:30 → leave_at 7:35:23, so leave now goes at the 00:35:30 poll. From
    // 00:37:30 the trip no longer lists stop 4 (LTC drops passed stops): done.
    const c = commute(option('2386523', 'EXETSHOL', 'ERNESCO2'), at('00:55:00'));
    const run = (until: string) =>
      replay({ polls: pollsFrom(snapshots, { until: at(until) }), commutes: [c], names: names() });
    const r = run('00:38:00');
    expect(r.messages.map(brief)).toEqual([
      '00:33:30 heads_up#0 sent Leave in 2 min',
      '00:35:30 leave_now#0 sent Leave now',
    ]);
    expect(r.messages[0]?.body).toBe(
      'Route 4 at 7:40 from Exeter at Sholto WB · 7 min late · arrive NS 7:48',
    );
    expect(run('00:37:00').states.get('plan-1')?.phase).toBe('LEAVE_SENT');
    expect(run('00:37:30').states.get('plan-1')?.phase).toBe('DONE');
  });

  it('a bus that catches up: leave now comes earlier, as soon as the prediction moves', () => {
    // Same trip, 1 min walk. Predicted 7:40:23 until the 00:36:00 snapshot jumps to 7:37:33:
    // leave_at goes from 7:38:23 to 7:35:33, already past, so leave now goes at 00:36:00.
    const c = commute(option('2386523', 'EXETSHOL', 'ERNESCO2', 1), at('00:55:00'));
    const r = replay({ polls: pollsFrom(snapshots), commutes: [c], names: names() });
    expect(r.messages.map(brief)).toEqual([
      '00:33:30 heads_up#0 sent Leave in 5 min',
      '00:36:00 leave_now#0 sent Leave now',
    ]);
    expect(r.messages[1]?.body).toBe('Route 4 in 2 min from Exeter at Sholto WB');
  });

  it('a bus slipping later: one update once leave_at has moved 3 min, not before (§5.4)', () => {
    // Trip 2385796 (Route 2) from Western at Phillip Aziz to Natural Science, scheduled 7:36:01,
    // predicted 7:41:44 at first (leave_at 7:36:44), then later every snapshot: 7:44:19 at
    // 00:36:00 (moved 2:35, held back) and 7:44:49 at 00:36:30 (moved 3:05, sent).
    const c = commute(option('2385796', 'WESTPHA3', 'NATSCI'), at('01:05:00'));
    const r = replay({ polls: pollsFrom(snapshots), commutes: [c], names: names() });
    expect(r.messages.map(formatMessage)).toEqual([
      '00:33:30Z heads_up#0 sent | Leave in 3 min | Route 2 at 7:41 from Western North of Phillip Aziz  NB · 6 min late · arrive NS 7:51',
      '00:36:30Z update#0 sent | Leave at 7:39 · 9 min late | Route 2 at 7:44 from Western North of Phillip Aziz  NB · arrive NS 7:54',
    ]);
    expect(r.states.get('plan-1')?.phase).toBe('HEADS_UP_SENT');
  });

  it('feed stale mid-commute: alerts carry on from the schedule, labelled as such (§5.5)', () => {
    // The poller holds nothing newer than 00:34:30, so from 00:37:00 the feed is stale.
    // Trip 2385832 (Route 2) at WHAREMPR (Wharncliffe at Blackfriars), scheduled 7:45:44, predicted 7:42:51.
    // Live: heads-up for 7:42. Stale: the schedule's leave_at 7:40:44 (moved only 2:53 from
    // what was said, so no update); leave now at the 00:41:00 poll, saying it is scheduled.
    const c = commute(option('2385832', 'WHAREMPR', 'WESTPHA3'), at('01:05:00'));
    const r = replay({
      polls: pollsFrom(snapshots.slice(0, 3), { until: at('00:42:00') }),
      commutes: [c],
      names: names(),
    });
    expect(r.messages.map(formatMessage)).toEqual([
      '00:33:30Z heads_up#0 sent | Leave in 4 min | Route 2 at 7:42 from Wharncliffe at Blackfriars NB · 3 min early · arrive NS 7:55',
      '00:41:00Z leave_now#0 sent | Leave now | Route 2 in 5 min from Wharncliffe at Blackfriars NB · scheduled time, no live data',
    ]);
  });

  it('no matching static: a fresh feed without the planned trip_id falls back to the schedule', () => {
    // Static trip 2314262 (schedule from 2026-11-29) is Route 2's 7:40:00 from Queens at
    // Richmond, the same run live as trip 2385832. Placed on 2026-11-25 as a planner on the
    // wrong feed version would, its trip_id is in no snapshot (CLAUDE.md §4.1 item 3).
    const trip = [...index.tripsByService.values()].flat().find((t) => t.trip.tripId === '2314262');
    const from = trip?.stopTimes.find((s) => s.stopSequence === 44);
    const to = trip?.stopTimes.find((s) => s.stopSequence === 56);
    if (trip === undefined || from === undefined || to === undefined) throw new Error('fixture');
    expect([from.stopId, to.stopId]).toEqual(['QUEERIC1', 'WESTPHA3']);
    const primary: WatchOption = {
      legs: [
        {
          tripId: trip.trip.tripId,
          routeId: trip.trip.routeId,
          serviceDate: SERVICE_DATE,
          fromStopId: from.stopId,
          toStopId: to.stopId,
          fromSeq: from.stopSequence,
          toSeq: to.stopSequence,
          departAt: serviceTimeToInstant(SERVICE_DATE, from.departureSecs),
          arriveAt: serviceTimeToInstant(SERVICE_DATE, to.arrivalSecs),
        },
      ],
      from: { stopId: from.stopId, walkMin: 4 },
      to: { stopId: to.stopId, walkMin: 5 },
    };
    // The live run is in every snapshot, so the feed is fresh: only the trip_id fails to match.
    expect(snapshots.every((s) => s.feed.trips.some((t) => t.tripId === '2385832'))).toBe(true);
    const r = replay({
      polls: pollsFrom(snapshots),
      commutes: [commute(primary, at('01:05:00'))],
      names: names(),
    });
    // Scheduled 7:40:00 → leave_at 7:35:00 (00:35:00Z).
    expect(r.messages.map(formatMessage)).toEqual([
      '00:33:30Z heads_up#0 sent | Leave in 2 min | Route 2 at 7:40 from Queens at Richmond 1 WB · scheduled time, no live data · arrive NS 7:56',
      '00:35:00Z leave_now#0 sent | Leave now | Route 2 in 5 min from Queens at Richmond 1 WB · scheduled time, no live data',
    ]);
  });

  it('duplicate polls (the same tick twice, or a feed served twice) send nothing twice', () => {
    const c = commute(option('2386523', 'EXETSHOL', 'ERNESCO2'), at('00:55:00'));
    const polls = pollsFrom(snapshots);
    const once = replay({ polls, commutes: [c], names: names() });
    // Every tick run twice, e.g. two timers firing.
    const doubled = polls.flatMap((p) => [p, p]);
    const twice = replay({ polls: doubled, commutes: [c], names: names() });
    expect(twice.messages).toEqual(once.messages);
    // Every other snapshot missing: each feed is seen on two polls.
    const thinned = pollsFrom(
      snapshots.filter((_, i) => i % 2 === 0),
      { until: at('00:38:00') },
    );
    expect(thinned.filter((p, i) => p.snapshot === thinned[i - 1]?.snapshot)).not.toHaveLength(0);
    const r = replay({ polls: thinned, commutes: [c], names: names() });
    expect(r.messages.map(brief)).toEqual([
      '00:33:30 heads_up#0 sent Leave in 2 min',
      '00:35:30 leave_now#0 sent Leave now',
    ]);
  });

  it('restart mid-commute: a new process from the saved state repeats nothing, misses nothing', () => {
    const c = commute(option('2385796', 'WESTPHA3', 'NATSCI'), at('01:05:00'));
    const polls = pollsFrom(snapshots);
    const whole = replay({ polls, commutes: [c], names: names() });
    // The process stops after 00:35:00 (heads-up sent) and a new one starts at 00:35:30 with
    // only what was saved: its own notification log is empty, so a repeat would be sent.
    const first = replay({ polls: polls.slice(0, 4), commutes: [c], names: names() });
    const state = first.states.get('plan-1');
    const watch = first.watches.get('plan-1');
    if (state === undefined || watch === undefined) throw new Error('no saved state');
    const second = replay({
      polls: polls.slice(4),
      commutes: [{ ...c, state, watch }],
      names: names(),
    });
    expect([...first.messages, ...second.messages]).toEqual(whole.messages);
    expect(delivered(whole.messages).map((m) => m.kind)).toEqual(['heads_up', 'update']);
  });

  it('a crash between sending and saving: the next poll resumes after the send, no repeat', () => {
    // The on-time Route 10 trip: heads-up at poll 0 (00:33:30), leave now at poll 5 (00:36:00).
    const c = commute(option('2388024', 'WONDFAN2', 'WONDBLAC'), at('00:55:00'));
    const polls = pollsFrom(snapshots);
    const clean = replay({ polls, commutes: [c], names: names() });
    // Both polls die after sending, before saving: the logged intent carries the state forward.
    const r = replay({ polls, commutes: [c], names: names(), crashAfterSend: new Set([0, 5]) });
    expect(r.messages.map(brief)).toEqual([
      '00:33:30 heads_up#0 sent Leave in 3 min',
      '00:36:00 leave_now#0 sent Leave now',
    ]);
    expect(r.messages).toEqual(clean.messages);
    expect(r.states.get('plan-1')).toEqual(clean.states.get('plan-1'));
  });

  it('a crash after recording the intent but before sending loses no alert', () => {
    // Same trip. Poll 0 dies before the heads-up is logged, poll 5 before leave now is: each
    // goes out on the next poll instead, worded for that poll.
    const c = commute(option('2388024', 'WONDFAN2', 'WONDBLAC'), at('00:55:00'));
    const polls = pollsFrom(snapshots);
    const clean = replay({ polls, commutes: [c], names: names() });
    const r = replay({ polls, commutes: [c], names: names(), crashBeforeSend: new Set([0, 5]) });
    expect(r.messages.map(brief)).toEqual([
      '00:34:00 heads_up#0 sent Leave in 2 min',
      '00:36:30 leave_now#0 sent Leave now',
    ]);
    expect(r.states.get('plan-1')).toEqual(clean.states.get('plan-1'));
  });

  it('a crash after "leave now" never turns into "no bus gets you there" on the next poll', () => {
    // Trip 2386523 (Route 4), 4 min walk: leave now goes at poll 4 (00:35:30, leave_at 7:35:23).
    // The 00:36:00 snapshot jumps the bus 2:50 earlier (7:40:23 → 7:37:33): leave_at 7:32:33.
    // Saved, the commute is LEAVE_SENT and the student is already on the way. If the save is
    // lost, the next poll must still know leave now went out, not judge the bus missed (§5.3).
    const c = commute(option('2386523', 'EXETSHOL', 'ERNESCO2'), at('00:55:00'));
    const polls = pollsFrom(snapshots);
    const clean = replay({ polls, commutes: [c], names: names() });
    const r = replay({ polls, commutes: [c], names: names(), crashAfterSend: new Set([4]) });
    expect(clean.messages.map(brief)).toEqual([
      '00:33:30 heads_up#0 sent Leave in 2 min',
      '00:35:30 leave_now#0 sent Leave now',
    ]);
    expect(r.messages).toEqual(clean.messages);
    expect(r.states.get('plan-1')).toEqual(clean.states.get('plan-1'));
    expect(r.watches.get('plan-1')).toEqual(clean.watches.get('plan-1'));
  });

  it('a crash after any send leaves the alerts and final state exactly as without it', () => {
    // Every poll of every real commute above crashes after sending, one at a time.
    const cases = [
      option('2388024', 'WONDFAN2', 'WONDBLAC'),
      option('2386523', 'EXETSHOL', 'ERNESCO2'),
      option('2386523', 'EXETSHOL', 'ERNESCO2', 1),
      option('2385796', 'WESTPHA3', 'NATSCI'),
    ];
    const polls = pollsFrom(snapshots, { until: at('00:47:00') });
    for (const o of cases) {
      const c = commute(o, at('01:05:00'));
      const clean = replay({ polls, commutes: [c], names: names() });
      for (let i = 0; i < polls.length; i++) {
        const r = replay({ polls, commutes: [c], names: names(), crashAfterSend: new Set([i]) });
        expect(r.messages, `crash at poll ${String(i)}`).toEqual(clean.messages);
        expect(r.states.get('plan-1')).toEqual(clean.states.get('plan-1'));
      }
    }
    // About 4 s alone (one full replay per poll per commute); the 5 s default fails under load.
  }, 60_000);

  it('counts pushes across one device: past 12 a day, the rest are held, not sent (§5.4)', () => {
    // Seven commutes on the on-time Route 10 trip, two alerts each: 14 messages.
    const o = option('2388024', 'WONDFAN2', 'WONDBLAC');
    const commutes = Array.from({ length: 7 }, (_, i) => ({
      ...commute(o, at('00:55:00')),
      id: `plan-${String(i)}`,
    }));
    const r = replay({ polls: pollsFrom(snapshots), commutes, names: names() });
    expect(r.messages.map((m) => `${m.kind} ${m.status} ${m.held ?? ''}`)).toEqual([
      ...Array<string>(7).fill('heads_up sent '),
      ...Array<string>(5).fill('leave_now sent '),
      ...Array<string>(2).fill('leave_now suppressed cap'),
    ]);
  });

  it('refuses a clock that goes backwards', () => {
    const c = commute(option('2386523', 'EXETSHOL', 'ERNESCO2'), at('00:55:00'));
    const polls = pollsFrom(snapshots).reverse();
    expect(() => replay({ polls, commutes: [c], names: names() })).toThrow(/backwards/);
  });

  // CLAUDE.md §5.6 cases on planned commutes (live trip_ids matching the static zip) live in
  // replay-matched.test.ts: on time, late 3½ / 8 / 16 min, early 1½ min, home stop skipped,
  // transfer missed; trip after midnight is in replay-after-midnight.test.ts. The cases below
  // need a matched capture (pnpm rt:capture + fixtures:trim) that
  // ltc/2026-11-30 (routes 02 and 13, 18:47–18:52 Toronto) does not contain.
  it.todo(
    'late ≥ 20 min, so the backup gets there first: needs a matched capture where a late bus on a campus route is overtaken by the next one (2026-11-30: at most 16 min late, with the next bus bunched behind it)',
  );
  it.todo(
    'early ≥ 3 min, enough for an update after the heads-up: needs a matched capture with a bus that early before campus (2026-11-30: at most 2:18 early at an ordinary stop on 02 or 13)',
  );
  it.todo(
    'cancelled before the heads-up: quiet switch to the backup (needs a matched capture with a CANCELED trip on a campus route; 2026-11-30 has none on 02 or 13)',
  );
  it.todo('cancelled after the heads-up: one update (needs the same capture, starting earlier)');
  it.todo(
    'home stop skipped after the heads-up: one update (needs a matched capture where a stop becomes SKIPPED mid-capture; on 2026-11-30 the detour skips were in every snapshot)',
  );
  it.todo(
    'transfer missed after the student was told: one update (needs a matched capture covering a whole commute, from 60 min before leave time, with the feeder late enough to break the transfer)',
  );
  it.todo(
    'timed wait (layover) in a replay: needs a matched capture starting ≥ 60 min before an untracked trip leaves a timed-wait stop (2026-11-30: the first is 02 at HALEBRY1 at 20:03; the 10 min waits at ARGYMAL2 from 20:17)',
  );
  it.todo('DST change days, spring and fall (needs matched captures on 2027-03-14 and 2027-11-07)');
  it.todo('holiday service (needs a matched capture on a holiday)');
  it.todo('static feed swap mid-day re-plans with new trip_ids (needs two matching versions)');
});
