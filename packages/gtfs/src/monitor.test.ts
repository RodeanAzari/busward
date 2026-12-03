import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AcademicCalendar, ScheduleItem } from './day.ts';
import { NO_LIVE, type LiveIndex, type LiveStop } from './live.ts';
import {
  INITIAL_STATE,
  isQuiet,
  MAX_PER_COMMUTE,
  missed,
  step,
  type MonitorState,
  type StepInput,
  type Watch,
  type WatchOption,
} from './monitor.ts';
import { alternativeFinder, planDay, type OutboundPlan } from './plan.ts';
import { parseStaticZip } from './static.ts';
import { indexFeed, timetableOn } from './timetable.ts';

// Plans come from the real LTC schedule in force from 2026-11-29 (fixture ltc/2026-11-25), the
// same cases as plan.test.ts. Live predictions are minimal hand-made LiveStop values in the
// shape indexLive returns for real snapshots (live.test.ts); real matched replays are M5's
// rt:replay suite. Expected times follow CLAUDE.md §5.3–§5.4, worked out by hand below.
//
// Direct (Monday 2026-11-30, class 9:30, home DUNDADE2 walk 4, NATSCI walk 3):
//   primary 2314240 dep 8:38 (seq 37) → NATSCI 9:04 (seq 59). leave_at = 8:38 − 4 − 1 = 8:33,
//     heads-up 10 min before = 8:23, monitoring from 7:33.
//   backup  2314205 dep 8:52 (seq 31) → NATSCI 9:19 (seq 53), door 9:22. leave_at 8:47.

const index = indexFeed(
  parseStaticZip(
    new Uint8Array(
      readFileSync(new URL('../../../data/fixtures/ltc/2026-11-25/static.zip', import.meta.url)),
    ),
  ),
);
const DAY = Temporal.PlainDate.from('2026-11-30');
const hm = (h: number, m = 0) => (h * 60 + m) * 60;
const calendar: AcademicCalendar = {
  terms: [
    { start: Temporal.PlainDate.from('2026-11-29'), end: Temporal.PlainDate.from('2027-02-06') },
  ],
  closures: [],
};

function plan(
  home: string,
  walkMin: number,
  startSecs: number,
): OutboundPlan & { status: 'PLANNED' } {
  const item: ScheduleItem = {
    id: 'c',
    buildingCode: 'NS',
    weekdays: [1],
    startSecs,
    endSecs: startSecs + hm(0, 50),
    firstDate: DAY,
    lastDate: DAY,
    intervalWeeks: 1,
    exdates: [],
    kind: 'class',
  };
  const day = planDay(timetableOn(index, DAY), {
    items: [item],
    calendar,
    overrides: { skips: [], pausedUntil: null },
    homes: [{ stopId: home, walkMin }],
    campusStops: new Map([['NS', [{ stopId: 'NATSCI', walkMin: 3 }]]]),
    buildings: new Map(),
    settings: { arriveBufferMin: 10, homeGapMin: 180 },
  });
  const c = day.commutes[0];
  if (c?.kind !== 'outbound' || c.status !== 'PLANNED') throw new Error('expected a plan');
  return c;
}

/** 2026-11-30 local wall time "H:MM[:SS]" → instant. */
const at = (hms: string) =>
  Temporal.PlainDateTime.from(`2026-11-30T${hms.padStart(hms.indexOf(':') === 1 ? 5 : 4, '0')}`)
    .toZonedDateTime('America/Toronto')
    .toInstant();
const clock = (i: Temporal.Instant | undefined) =>
  i?.toZonedDateTimeISO('America/Toronto').toPlainTime().toString() ?? null;

const p = plan('DUNDADE2', 4, hm(9, 30));
const PRIMARY = p.primary;
const BACKUP = p.backup?.option ?? null;
const WATCH: Watch = { primary: PRIMARY, backup: BACKUP, classStartAt: at('9:30') };

/** A live feed: `trip|seq` → stop state; anything else has no data. */
function live(entries: Record<string, LiveStop>): LiveIndex {
  return {
    at: (trip, date, seq) =>
      (date.equals(DAY) ? entries[`${trip}|${String(seq)}`] : undefined) ?? { kind: 'none' },
  };
}
const predicted = (dep: string, arr = dep): LiveStop => ({
  kind: 'predicted',
  departAt: at(dep),
  departScheduledAt: null,
  arriveAt: at(arr),
});

interface Sent {
  at: string;
  kind: string;
  seq: number;
  reason: string | null;
  bus: string | null;
  leave: string | null;
  live: boolean | null;
  held: string | null;
  urgent: boolean;
  /** The backup the message offers (its first departure), if any. */
  backup: string | null;
  leaveSent: boolean;
}

/** Tick every 30 s from `from` to `to` (inclusive), like the poller. */
function run(
  from: string,
  to: string,
  opts: {
    watch?: Watch;
    state?: MonitorState;
    liveAt?: (now: Temporal.Instant) => LiveIndex;
    input?: Partial<StepInput>;
    /** Extra action at a time (e.g. "I missed it"). */
    actions?: Record<string, (s: MonitorState, w: Watch, i: StepInput) => ReturnType<typeof step>>;
  } = {},
) {
  let state = opts.state ?? INITIAL_STATE;
  let watch = opts.watch ?? WATCH;
  const sent: Sent[] = [];
  const phases: [string, string][] = [];
  let sentToday = opts.input?.sentToday ?? 0;
  for (
    let now = at(from);
    Temporal.Instant.compare(now, at(to)) <= 0;
    now = now.add({ seconds: 30 })
  ) {
    const input: StepInput = {
      now,
      live: opts.liveAt?.(now) ?? NO_LIVE,
      headsUpMin: 10,
      quietHours: null,
      ...opts.input,
      sentToday,
    };
    const action = opts.actions?.[clock(now) ?? ''];
    // The action (if any) first, then the regular tick on the state it left.
    const steps = [...(action ? [action] : []), step];
    for (const run of steps) {
      const r = run(state, watch, input);
      if (r.state.phase !== state.phase) phases.push([clock(now) ?? '', r.state.phase]);
      state = r.state;
      watch = r.watch;
      const m = r.message;
      if (m !== null) {
        if (m.held === null) sentToday++;
        sent.push({
          at: clock(now) ?? '',
          kind: m.kind,
          seq: m.sequence,
          reason: m.reason,
          bus: m.trip?.option.legs.map((l) => l.tripId).join('+') ?? null,
          leave: clock(m.trip?.leaveAt),
          live: m.trip?.live ?? null,
          held: m.held,
          urgent: m.urgent,
          backup: clock(m.backup?.departAt),
          leaveSent: m.leaveSent,
        });
      }
    }
  }
  return { sent, state, watch, phases };
}
const brief = (s: Sent[]) =>
  s.map(
    (m) =>
      `${m.at} ${m.kind}#${String(m.seq)} ${m.bus ?? '-'} leave ${m.leave ?? '-'}${m.reason ? ` (${m.reason})` : ''}${m.held ? ` [held: ${m.held}]` : ''}`,
  );

describe('the plan used here', () => {
  it('is the real route 2 plan from plan.test.ts', () => {
    expect(PRIMARY.legs[0]?.tripId).toBe('2314240');
    expect(PRIMARY.legs[0]?.fromSeq).toBe(37);
    expect(BACKUP?.legs[0]?.tripId).toBe('2314205');
  });
});

describe('step: bus on time, no live data (§5.3)', () => {
  const r = run('7:00', '9:00');
  it('sends a heads-up at leave − 10 min and leave now at leave_at, nothing else', () => {
    expect(brief(r.sent)).toEqual([
      '08:23:00 heads_up#0 2314240 leave 08:33:00',
      '08:33:00 leave_now#0 2314240 leave 08:33:00',
    ]);
  });
  it('labels scheduled times as not live (§5.5)', () => {
    expect(r.sent.every((m) => m.live === false)).toBe(true);
  });
  it('only "leave now" is time-sensitive', () => {
    expect(r.sent.map((m) => m.urgent)).toEqual([false, true]);
  });
  it('walks the state machine and finishes', () => {
    expect(r.phases).toEqual([
      ['07:33:00', 'MONITORING'],
      ['08:23:00', 'HEADS_UP_SENT'],
      ['08:33:00', 'LEAVE_SENT'],
      ['08:43:30', 'DONE'],
    ]);
  });
});

describe('step: late and early buses', () => {
  const lateFrom = (when: string, dep: string, arr?: string) => (now: Temporal.Instant) =>
    Temporal.Instant.compare(now, at(when)) >= 0
      ? live({ '2314240|37': predicted(dep), ...(arr ? { '2314240|59': predicted(arr) } : {}) })
      : NO_LIVE;

  it('late 3 min from the start: alerts move with it, no update needed', () => {
    const r = run('7:00', '8:50', { liveAt: lateFrom('7:00', '8:41') });
    expect(brief(r.sent)).toEqual([
      '08:26:00 heads_up#0 2314240 leave 08:36:00',
      '08:36:00 leave_now#0 2314240 leave 08:36:00',
    ]);
    expect(r.sent[0]?.live).toBe(true);
  });

  it('late 3 min after the heads-up: one update (exactly the 3 min threshold)', () => {
    const r = run('8:00', '8:50', { liveAt: lateFrom('8:25', '8:41') });
    expect(brief(r.sent)).toEqual([
      '08:23:00 heads_up#0 2314240 leave 08:33:00',
      '08:25:00 update#0 2314240 leave 08:36:00 (moved)',
      '08:36:00 leave_now#0 2314240 leave 08:36:00',
    ]);
    expect(r.sent[1]?.leaveSent).toBe(false);
  });

  it('late 2 min after the heads-up: below the threshold, no update', () => {
    const r = run('8:00', '8:50', { liveAt: lateFrom('8:25', '8:40') });
    expect(brief(r.sent)).toEqual([
      '08:23:00 heads_up#0 2314240 leave 08:33:00',
      '08:35:00 leave_now#0 2314240 leave 08:35:00',
    ]);
  });

  it('late 8 min after leave now: one update, still the same bus', () => {
    const r = run('8:00', '8:55', { liveAt: lateFrom('8:34', '8:46') });
    expect(brief(r.sent)).toEqual([
      '08:23:00 heads_up#0 2314240 leave 08:33:00',
      '08:33:00 leave_now#0 2314240 leave 08:33:00',
      '08:34:00 update#0 2314240 leave 08:41:00 (moved)',
    ]);
    // Q35: the update after "leave now" is marked so its text gives the new bus time, not a
    // leave time already past.
    expect(r.sent.map((m) => m.leaveSent)).toEqual([false, false, true]);
  });

  it('late 20 min and arriving after class starts: switches to the backup if it arrives sooner', () => {
    // 2314240 now departs 8:58 and reaches NATSCI 9:28 → door 9:31, after the 9:30 start.
    // Backup 2314205 on time: door 9:22. Switch, with one update.
    const r = run('8:00', '8:50', { liveAt: lateFrom('8:25', '8:58', '9:28') });
    expect(brief(r.sent)).toEqual([
      '08:23:00 heads_up#0 2314240 leave 08:33:00',
      '08:25:30 update#0 2314205 leave 08:47:00 (late)', // confirmed on the second poll
      '08:47:00 leave_now#0 2314205 leave 08:47:00',
    ]);
  });

  it('late 20 min but the backup is no better: stays, and says the new time', () => {
    const r = run('8:00', '8:40', {
      liveAt: (now) =>
        Temporal.Instant.compare(now, at('8:25')) >= 0
          ? live({
              '2314240|37': predicted('8:58'),
              '2314240|59': predicted('9:28'),
              '2314205|31': predicted('9:10'),
              '2314205|53': predicted('9:40'),
            })
          : NO_LIVE,
    });
    expect(brief(r.sent)).toEqual([
      '08:23:00 heads_up#0 2314240 leave 08:33:00',
      '08:25:00 update#0 2314240 leave 08:53:00 (moved)',
    ]);
  });

  it('never offers a backup the student can no longer catch (regression, real data 2026-12-02)', () => {
    // Seen replaying 2026-12-02 (route 02 at Dundas at Adelaide, ~30 min late): updates at 2:55
    // and 3:00 offered "backup 2:45 (on time)", a bus with no live data whose timetabled
    // departure had passed 10–15 min earlier. Here: 2314240 runs 20 min late (8:58, leave_at
    // 8:53; NATSCI 9:24 by carried delay, door 9:27), then 24 min (9:02, leave_at 8:57, door
    // 9:31) from 8:50. The backup 2314205 has no live data, so it is due at 8:52 (leave_at
    // 8:47): offered with the heads-up at 8:43, not with the 8:50 update, 3 min past its
    // leave_at. (Not catchable, so the late primary is not swapped for it either.)
    const r = run('8:30', '8:51', {
      liveAt: (now) =>
        live({
          '2314240|37': predicted(Temporal.Instant.compare(now, at('8:50')) < 0 ? '8:58' : '9:02'),
        }),
    });
    expect(
      r.sent.map(
        (m) => `${m.at} ${m.kind} ${m.bus ?? '-'} ${m.reason ?? ''} backup ${m.backup ?? '-'}`,
      ),
    ).toEqual([
      '08:43:00 heads_up 2314240  backup 08:52:00',
      '08:50:00 update 2314240 moved backup -',
    ]);
  });

  it('early 4 min after the heads-up: update, then leave now earlier (§5.3)', () => {
    const r = run('8:00', '8:40', { liveAt: lateFrom('8:24', '8:34') });
    expect(brief(r.sent)).toEqual([
      '08:23:00 heads_up#0 2314240 leave 08:33:00',
      '08:24:00 update#0 2314240 leave 08:29:00 (moved)',
      '08:29:00 leave_now#0 2314240 leave 08:29:00',
    ]);
  });

  it('early 4 min known from the start: heads-up and leave now simply come earlier', () => {
    const r = run('7:00', '8:40', { liveAt: lateFrom('7:00', '8:34') });
    expect(brief(r.sent)).toEqual([
      '08:19:00 heads_up#0 2314240 leave 08:29:00',
      '08:29:00 leave_now#0 2314240 leave 08:29:00',
    ]);
  });
});

describe('step: cancelled and skipped', () => {
  const from =
    (when: string, s: LiveStop, key = '2314240|37') =>
    (now: Temporal.Instant) =>
      Temporal.Instant.compare(now, at(when)) >= 0 ? live({ [key]: s }) : NO_LIVE;

  it('cancelled before the heads-up: switches quietly, alerts are for the backup', () => {
    const r = run('7:00', '9:00', { liveAt: from('8:00', { kind: 'canceled' }) });
    expect(brief(r.sent)).toEqual([
      '08:37:00 heads_up#0 2314205 leave 08:47:00',
      '08:47:00 leave_now#0 2314205 leave 08:47:00',
    ]);
  });

  it('cancelled after the heads-up: one update naming the backup, then leave now for it', () => {
    const r = run('8:00', '9:00', { liveAt: from('8:25', { kind: 'canceled' }) });
    expect(brief(r.sent)).toEqual([
      '08:23:00 heads_up#0 2314240 leave 08:33:00',
      '08:25:30 update#0 2314205 leave 08:47:00 (canceled)', // confirmed on the second poll
      '08:47:00 leave_now#0 2314205 leave 08:47:00',
    ]);
    expect(r.phases).toContainEqual(['08:25:30', 'REPLANNED']);
  });

  it('cancelled after leave now (student at the stop): update to the backup', () => {
    const r = run('8:00', '9:00', { liveAt: from('8:35', { kind: 'canceled' }) });
    expect(brief(r.sent)).toEqual([
      '08:23:00 heads_up#0 2314240 leave 08:33:00',
      '08:33:00 leave_now#0 2314240 leave 08:33:00',
      '08:35:30 update#0 2314205 leave 08:47:00 (canceled)',
      '08:47:00 leave_now#1 2314205 leave 08:47:00',
    ]);
  });

  it('a switch message names the bus it replaces', () => {
    const r = step(
      {
        ...INITIAL_STATE,
        phase: 'HEADS_UP_SENT',
        told: { leaveAt: at('8:33'), tripId: '2314240', departAt: at('8:38') },
        confirming: '2314240', // the cancellation was seen on the poll before too
      },
      WATCH,
      {
        now: at('8:25'),
        live: live({ '2314240|37': { kind: 'canceled' } }),
        headsUpMin: 10,
        quietHours: null,
        sentToday: 1,
      },
    );
    expect(r.message?.previous?.option.legs[0]?.tripId).toBe('2314240');
    expect(r.message?.trip?.option.legs[0]?.tripId).toBe('2314205');
  });

  it('home stop skipped: treated like a cancellation', () => {
    const r = run('8:00', '8:50', { liveAt: from('8:25', { kind: 'skipped' }) });
    expect(r.sent[1]).toMatchObject({ kind: 'update', reason: 'skipped', bus: '2314205' });
  });

  it('campus stop skipped: the bus cannot drop the student there, so switch', () => {
    const r = run('8:00', '8:50', { liveAt: from('8:25', { kind: 'skipped' }, '2314240|59') });
    expect(r.sent[1]).toMatchObject({ kind: 'update', reason: 'skipped', bus: '2314205' });
  });

  it('bus left early, before leave now could go out: switch to the backup', () => {
    const r = run('8:00', '8:50', { liveAt: from('8:27', { kind: 'passed' }) });
    expect(r.sent[1]).toMatchObject({ kind: 'update', reason: 'passed', bus: '2314205' });
  });

  it('nothing else gets there: one no_route message, then silence', () => {
    const r = run('8:00', '9:00', {
      watch: { ...WATCH, backup: null },
      liveAt: from('8:25', { kind: 'canceled' }),
    });
    expect(brief(r.sent)).toEqual([
      '08:23:00 heads_up#0 2314240 leave 08:33:00',
      '08:25:30 no_route#0 - leave - (canceled)',
    ]);
    expect(r.state.phase).toBe('EXPIRED');
  });

  it('cancelled on one poll only (a feed glitch): no switch, no message', () => {
    // LTC's feed sometimes jumps for a single 30 s snapshot and comes back (2026-12-02 15:03:52,
    // a route 104 trip moved 10 min for one snapshot). A switch is never undone, so it waits
    // for a second poll.
    const r = run('8:00', '8:50', {
      liveAt: (now) =>
        Temporal.Instant.compare(now, at('8:25')) === 0
          ? live({ '2314240|37': { kind: 'canceled' } })
          : NO_LIVE,
    });
    expect(brief(r.sent)).toEqual([
      '08:23:00 heads_up#0 2314240 leave 08:33:00',
      '08:33:00 leave_now#0 2314240 leave 08:33:00',
    ]);
  });

  it('a trigger that comes and goes must be seen twice in a row', () => {
    // Cancelled at 8:25, fine at 8:25:30, cancelled again from 8:26: the switch is at 8:26:30.
    const r = run('8:00', '8:50', {
      liveAt: (now) =>
        Temporal.Instant.compare(now, at('8:25')) === 0 ||
        Temporal.Instant.compare(now, at('8:26')) >= 0
          ? live({ '2314240|37': { kind: 'canceled' } })
          : NO_LIVE,
    });
    expect(brief(r.sent).slice(0, 2)).toEqual([
      '08:23:00 heads_up#0 2314240 leave 08:33:00',
      '08:26:30 update#0 2314205 leave 08:47:00 (canceled)',
    ]);
  });

  it('late for one poll only: stays on the bus, says nothing', () => {
    // One snapshot has 2314240 20 min late (door after class, backup sooner); the next is back.
    const r = run('8:00', '8:40', {
      liveAt: (now) =>
        Temporal.Instant.compare(now, at('8:25')) === 0
          ? live({ '2314240|37': predicted('8:58'), '2314240|59': predicted('9:28') })
          : NO_LIVE,
    });
    expect(brief(r.sent)).toEqual([
      '08:23:00 heads_up#0 2314240 leave 08:33:00',
      '08:33:00 leave_now#0 2314240 leave 08:33:00',
    ]);
  });

  it('the bus being confirmed is kept in the state (so a restart does not lose it)', () => {
    const input: StepInput = {
      now: at('8:25'),
      live: live({ '2314240|37': { kind: 'canceled' } }),
      headsUpMin: 10,
      quietHours: null,
      sentToday: 1,
    };
    const told = { leaveAt: at('8:33'), tripId: '2314240', departAt: at('8:38') };
    const first = step({ ...INITIAL_STATE, phase: 'HEADS_UP_SENT', told }, WATCH, input);
    expect(first.message).toBeNull();
    expect(first.state).toMatchObject({ phase: 'HEADS_UP_SENT', confirming: '2314240' });
    const second = step(first.state, first.watch, { ...input, now: at('08:25:30') });
    expect(second.message).toMatchObject({ kind: 'update', reason: 'canceled' });
    expect(second.state.confirming).toBeNull();
  });

  it('a restart that loses the first sighting delays the switch by one poll, nothing worse', () => {
    // The first sighting is saved like any state change; if the process dies before that save,
    // the next poll counts as the first again.
    const input: StepInput = {
      now: at('8:25'),
      live: live({ '2314240|37': { kind: 'canceled' } }),
      headsUpMin: 10,
      quietHours: null,
      sentToday: 1,
    };
    const told = { leaveAt: at('8:33'), tripId: '2314240', departAt: at('8:38') };
    const before = { ...INITIAL_STATE, phase: 'HEADS_UP_SENT' as const, told };
    const lost = step(before, WATCH, { ...input, now: at('08:25:30') });
    expect(lost.message).toBeNull();
    const next = step(lost.state, lost.watch, { ...input, now: at('8:26') });
    expect(next.message).toMatchObject({ kind: 'update', reason: 'canceled', sequence: 0 });
  });

  it('re-plans onto a late bus whose timetabled time has passed but that can still be caught', () => {
    // Real timetable search (alternativeFinder), no stored backup. 2314240 runs 17 min late
    // (8:55, leave_at 8:50, heads-up 8:40; NATSCI by carried delay 9:21, door 9:24, in time)
    // and is cancelled from 8:48. By then 2314205's timetabled leave_at (8:47) has passed, but
    // it is running 8 min late: DUNDADE2 9:00, NATSCI 9:26 → leave_at 8:55, door 9:29. Earlier
    // buses in the 30 min look-back (no live data, timetabled leave_at passed) are skipped.
    const r = run('8:00', '8:50', {
      watch: { ...WATCH, backup: null },
      liveAt: (now) =>
        Temporal.Instant.compare(now, at('8:48')) < 0
          ? live({ '2314240|37': predicted('8:55') })
          : live({
              '2314240|37': { kind: 'canceled' },
              '2314205|31': predicted('9:00'),
              '2314205|53': predicted('9:26'),
            }),
      input: {
        findAlternative: alternativeFinder(
          timetableOn(index, DAY),
          [{ stopId: 'DUNDADE2', walkMin: 4 }],
          [{ stopId: 'NATSCI', walkMin: 3 }],
        ),
      },
    });
    expect(brief(r.sent)).toEqual([
      '08:40:00 heads_up#0 2314240 leave 08:50:00',
      '08:48:30 update#0 2314205 leave 08:55:00 (canceled)',
    ]);
  });

  it('searches for an alternative when there is no stored backup, skipping cancelled ones', () => {
    const asked: string[][] = [];
    const findAlternative = (after: Temporal.Instant, exclude: ReadonlySet<string>) => {
      asked.push([clock(after) ?? '', ...[...exclude].sort()]);
      return exclude.has('2314205') ? null : BACKUP;
    };
    const r = run('8:00', '8:30', {
      watch: { ...WATCH, backup: null },
      liveAt: from('8:25', { kind: 'canceled' }),
      input: { findAlternative },
    });
    expect(r.sent[1]).toMatchObject({ kind: 'update', reason: 'canceled', bus: '2314205' });
    // First every replacement (from 30 min back: a late bus can still be caught), each without
    // the buses already looked at, until none is left (Q38); then the new bus's own backup.
    expect(asked.slice(0, 3)).toEqual([
      ['07:55:30', '2314240'],
      ['07:55:30', '2314205', '2314240'],
      ['08:52:01', '2314205', '2314240'],
    ]);
  });
});

describe('step: one-transfer trip (route 4 then route 2, class 10:30)', () => {
  // plan.test.ts: 2314904 EDENVERU 9:20:25 → RICHQUEE 9:37; 2314242 QUEERIC1 9:45 → NATSCI 10:04.
  // leave_at = 9:20:25 − 5 − 1 = 9:14:25. Backup 2314903+2314207 (EDENVERU 9:35:21), leave 9:29:21.
  const t = plan('EDENVERU', 5, hm(10, 30));
  const watch: Watch = {
    primary: t.primary,
    backup: t.backup?.option ?? null,
    classStartAt: at('10:30'),
  };
  const seq = (o: WatchOption, leg: number, end: 'fromSeq' | 'toSeq') => o.legs[leg]?.[end] ?? -1;

  it('first leg running 5 min late breaks the 4 min connection: switch to the backup', () => {
    // Arrives RICHQUEE 9:42 → only 3 min to make 9:45 at QUEERIC1.
    const key = `2314904|${String(seq(t.primary, 0, 'toSeq'))}`;
    const r = run('9:00', '9:20', {
      watch,
      liveAt: (now) =>
        Temporal.Instant.compare(now, at('9:06')) >= 0
          ? live({ [key]: predicted('9:42') })
          : NO_LIVE,
    });
    expect(brief(r.sent)).toEqual([
      '09:04:30 heads_up#0 2314904+2314242 leave 09:14:25',
      '09:06:30 update#0 2314903+2314207 leave 09:29:21 (transfer)',
    ]);
  });

  it('second bus cancelled: the transfer is broken', () => {
    const key = `2314242|${String(seq(t.primary, 1, 'fromSeq'))}`;
    const r = run('9:00', '9:10', {
      watch,
      liveAt: (now) =>
        Temporal.Instant.compare(now, at('9:06')) >= 0
          ? live({ [key]: { kind: 'canceled' } })
          : NO_LIVE,
    });
    expect(r.sent[1]).toMatchObject({ kind: 'update', bus: '2314903+2314207' });
  });
});

describe('step: robustness', () => {
  it('feed goes stale mid-commute: falls back to the schedule, labelled not live (§5.5)', () => {
    const r = run('8:00', '8:40', {
      liveAt: (now) =>
        Temporal.Instant.compare(now, at('8:28')) < 0
          ? live({ '2314240|37': predicted('8:38') })
          : NO_LIVE,
    });
    expect(r.sent.map((m) => [m.kind, m.live])).toEqual([
      ['heads_up', true],
      ['leave_now', false],
    ]);
  });

  it('a duplicate poll (same time, same feed) sends nothing new', () => {
    const input: StepInput = {
      now: at('8:23'),
      live: NO_LIVE,
      headsUpMin: 10,
      quietHours: null,
      sentToday: 0,
    };
    const first = step({ ...INITIAL_STATE, phase: 'MONITORING' }, WATCH, input);
    expect(first.message?.kind).toBe('heads_up');
    expect(step(first.state, first.watch, input).message).toBeNull();
  });

  it('resumes from stored state after a restart: no repeat, nothing missed', () => {
    const before = run('8:00', '8:25');
    // State survives (database); the process was down 8:25–8:32.
    const after = run('8:32', '8:50', { state: before.state, watch: before.watch });
    expect(brief([...before.sent, ...after.sent])).toEqual([
      '08:23:00 heads_up#0 2314240 leave 08:33:00',
      '08:33:00 leave_now#0 2314240 leave 08:33:00',
    ]);
  });

  it('down past the leave time: no late "leave now" for a bus that cannot be caught', () => {
    // Too late for 2314240 on the first poll back and again 30 s later; then the backup.
    const r = run('8:40', '9:00');
    expect(brief(r.sent)).toEqual([
      '08:40:30 heads_up#0 2314205 leave 08:47:00',
      '08:47:00 leave_now#0 2314205 leave 08:47:00',
    ]);
  });

  it('down until after class started: expires silently', () => {
    const r = run('9:31', '9:35');
    expect(r.sent).toEqual([]);
    expect(r.state.phase).toBe('EXPIRED');
  });

  it('caps pushes per commute at 4 and never holds back "leave now" for updates', () => {
    // The bus jumps ±4 min every minute after the heads-up.
    const r = run('8:00', '8:50', {
      liveAt: (now) => {
        const m = Math.floor(now.epochMilliseconds / 60_000) % 2;
        return Temporal.Instant.compare(now, at('8:24')) >= 0
          ? live({ '2314240|37': predicted(m === 0 ? '8:44' : '8:48') })
          : NO_LIVE;
      },
    });
    const delivered = r.sent.filter((m) => m.held === null);
    expect(delivered.length).toBe(MAX_PER_COMMUTE);
    expect(delivered.map((m) => m.kind)).toContain('leave_now');
    expect(r.sent.filter((m) => m.held === 'cap').length).toBeGreaterThan(0);
  });

  it('caps pushes per device per day at 12', () => {
    const r = run('8:00', '8:40', { input: { sentToday: 12 } });
    expect(r.sent.map((m) => m.held)).toEqual(['cap', 'cap']);
  });
});

describe('step: quiet hours (§5.4)', () => {
  it('hold alerts when the class starts after quiet hours end', () => {
    const r = run('8:00', '8:40', {
      input: { quietHours: { startSecs: hm(22), endSecs: hm(8, 30) } },
    });
    expect(r.sent.map((m) => [m.kind, m.held])).toEqual([
      ['heads_up', 'quiet_hours'],
      ['leave_now', null],
    ]);
  });
  it('still alert for a class starting inside quiet hours', () => {
    const r = run('8:00', '8:40', {
      input: { quietHours: { startSecs: hm(22), endSecs: hm(10) } },
    });
    expect(r.sent.map((m) => m.held)).toEqual([null, null]);
  });
  it('windows wrap midnight', () => {
    const q = { startSecs: hm(22), endSecs: hm(7) };
    expect(isQuiet(at('23:30'), at('9:30'), q)).toBe(true);
    expect(isQuiet(at('6:59'), at('9:30'), q)).toBe(true);
    expect(isQuiet(at('7:00'), at('9:30'), q)).toBe(false);
    expect(isQuiet(at('21:59'), at('9:30'), q)).toBe(false);
    expect(isQuiet(at('23:30'), at('9:30'), null)).toBe(false);
  });
});

describe('missed: "I missed it" (§5.3)', () => {
  it('after leave now: moves to the backup with one update, then leave now for it', () => {
    const r = run('8:00', '9:00', { actions: { '08:36:00': (s, w, i) => missed(s, w, i) } });
    expect(brief(r.sent)).toEqual([
      '08:23:00 heads_up#0 2314240 leave 08:33:00',
      '08:33:00 leave_now#0 2314240 leave 08:33:00',
      '08:36:00 update#0 2314205 leave 08:47:00 (missed)',
      '08:47:00 leave_now#1 2314205 leave 08:47:00',
    ]);
  });

  it('after the commute was marked done (bus gone): still re-plans', () => {
    const r = run('8:00', '8:50', { actions: { '08:45:00': (s, w, i) => missed(s, w, i) } });
    expect(r.sent.slice(-2).map((m) => [m.kind, m.bus])).toEqual([
      ['update', '2314205'],
      ['leave_now', '2314205'],
    ]);
  });
});

describe('founder answers to OPEN_QUESTIONS Q32–Q38 (2026-12-03)', () => {
  const realFinder = alternativeFinder(
    timetableOn(index, DAY),
    [{ stopId: 'DUNDADE2', walkMin: 4 }],
    [{ stopId: 'NATSCI', walkMin: 3 }],
  );
  // Route 02, stop_times.txt, DUNDADE2 → NATSCI (seqs 31 → 53 or 37 → 59): 2314204 8:23 → 8:49,
  // 2314240 8:38 → 9:04 (primary), 2314205 8:52 → 9:19 (backup), 2394465 9:03 → 9:30,
  // 2314241 9:07 → 9:34. Door = NATSCI + 3 min; class 9:30.
  const after = (when: string, entries: Record<string, LiveStop>) => (now: Temporal.Instant) =>
    Temporal.Instant.compare(now, at(when)) >= 0 ? live(entries) : NO_LIVE;

  describe('Q32: "leave now" when leave_at passed between two polls', () => {
    // Heads-up at 8:23 for leave_at 8:33. At 8:30 the prediction jumps earlier, past leave_at.
    const jump = (dep: string) =>
      run('8:00', '8:31', {
        liveAt: after('8:30', { '2314240|37': predicted(dep) }),
        input: { findAlternative: realFinder },
      });

    it('70 s past (one poll interval + the 1 min margin is 90 s): leave now, not "too late"', () => {
      // Bus 8:33:50 → leave_at 8:28:50. Before Q32: nothing at 8:30, then "too late" at 8:30:30.
      expect(brief(jump('08:33:50').sent)).toEqual([
        '08:23:00 heads_up#0 2314240 leave 08:33:00',
        '08:30:00 leave_now#0 2314240 leave 08:28:50',
      ]);
    });

    it('exactly 90 s past: still leave now', () => {
      expect(brief(jump('08:33:30').sent)[1]).toBe('08:30:00 leave_now#0 2314240 leave 08:28:30');
    });

    it('91 s past: too late for it; moved on after the second poll', () => {
      expect(brief(jump('08:33:29').sent)).toEqual([
        '08:23:00 heads_up#0 2314240 leave 08:33:00',
        '08:30:30 update#0 2314205 leave 08:47:00 (too_late)',
      ]);
    });
  });

  describe('Q37: a switch away from a bus that is gone is never held by the caps', () => {
    // Heads-up [1]; the bus slips to 8:42 [2] and 8:46 [3]; then it is cancelled from 8:28. The
    // switch is the 4th push while "leave now" is still owed one: before Q37 it was held.
    const slipThenCancel = (now: Temporal.Instant) => {
      const t = (hms: string) => Temporal.Instant.compare(now, at(hms)) >= 0;
      if (t('8:35')) {
        return live({ '2314240|37': { kind: 'canceled' }, '2314205|31': predicted('8:56') });
      }
      if (t('8:28')) return live({ '2314240|37': { kind: 'canceled' } });
      if (t('8:26')) return live({ '2314240|37': predicted('8:46') });
      if (t('8:24')) return live({ '2314240|37': predicted('8:42') });
      return NO_LIVE;
    };

    it('the cancellation goes out, "leave now" for the new bus still does, a later "moved" is capped', () => {
      const r = run('8:00', '8:55', { liveAt: slipThenCancel });
      expect(brief(r.sent)).toEqual([
        '08:23:00 heads_up#0 2314240 leave 08:33:00',
        '08:24:00 update#0 2314240 leave 08:37:00 (moved)',
        '08:26:00 update#1 2314240 leave 08:41:00 (moved)',
        '08:28:30 update#2 2314205 leave 08:47:00 (canceled)',
        // 2314205 now 8:56: leave_at 8:51, 4 min from what was said. Not uncapped: held.
        '08:35:00 update#3 2314205 leave 08:51:00 (moved) [held: cap]',
        '08:51:00 leave_now#0 2314205 leave 08:51:00',
      ]);
      expect(r.state.sent).toBe(MAX_PER_COMMUTE);
    });

    it('also past the daily cap, and for "too late" and "I missed it"', () => {
      const cancelled = run('8:00', '8:30', {
        liveAt: after('8:25', { '2314240|37': { kind: 'canceled' } }),
        input: { sentToday: 12 },
      });
      expect(cancelled.sent.map((m) => `${m.kind} ${m.reason ?? '-'} ${m.held ?? 'sent'}`)).toEqual(
        ['heads_up - cap', 'update canceled sent'],
      );
      // Back after being down 8:24–8:40, with the commute's pushes used up: too late for
      // 2314240 (leave_at 8:33), confirmed at 8:40:30.
      const late = run('8:40', '8:41', {
        state: {
          ...INITIAL_STATE,
          phase: 'HEADS_UP_SENT',
          sent: MAX_PER_COMMUTE,
          told: { leaveAt: at('8:33'), tripId: '2314240', departAt: at('8:38') },
        },
      });
      expect(late.sent.map((m) => `${m.reason ?? '-'} ${m.held ?? 'sent'}`)).toEqual([
        'too_late sent',
      ]);
      const gone = run('8:00', '8:40', {
        input: { sentToday: 12 },
        actions: { '08:34:00': (s, w, i) => missed(s, w, i) },
      });
      expect(gone.sent.map((m) => `${m.kind} ${m.held ?? 'sent'}`)).toEqual([
        'heads_up cap',
        'leave_now cap',
        'update sent',
      ]);
    });

    it('quiet hours still hold it (§5.4 unchanged)', () => {
      const r = run('8:00', '8:30', {
        liveAt: after('8:25', { '2314240|37': { kind: 'canceled' } }),
        input: { quietHours: { startSecs: hm(22), endSecs: hm(8, 30) } },
      });
      expect(r.sent.map((m) => `${m.kind} ${m.held ?? 'sent'}`)).toEqual([
        'heads_up quiet_hours',
        'update quiet_hours',
      ]);
    });

    it('a "late" switch (the bus still runs) stays capped', () => {
      // As "late 20 min and arriving after class starts", with three pushes already counted.
      const r = run('8:24', '8:30', {
        state: {
          ...INITIAL_STATE,
          phase: 'HEADS_UP_SENT',
          sent: 3,
          told: { leaveAt: at('8:33'), tripId: '2314240', departAt: at('8:38') },
        },
        liveAt: after('8:25', { '2314240|37': predicted('8:58'), '2314240|59': predicted('9:28') }),
      });
      expect(brief(r.sent)).toEqual([
        '08:25:30 update#0 2314205 leave 08:47:00 (late) [held: cap]',
      ]);
    });
  });

  describe('Q38: a cancelled bus is replaced using live times', () => {
    it('all late: the bus reaching the door soonest, not the stored backup', () => {
      // At 8:25:30 the backup 2314205 runs 15 min late (9:07 → NATSCI 9:34, door 9:37); 2394463
      // (timetable 8:33 → 9:00) runs 17 min late (8:50 → 9:31, door 9:34); 2394465 is on time
      // (9:03 → 9:30, door 9:33); 2314241 on time (9:07 → 9:34, door 9:37). Before Q38 the
      // backup was promoted.
      const r = run('8:00', '8:26', {
        liveAt: after('8:25', {
          '2314240|37': { kind: 'canceled' },
          '2394463|37': predicted('8:50'),
          '2394463|59': predicted('9:31'),
          '2314205|31': predicted('9:07'),
          '2314205|53': predicted('9:34'),
          '2394465|31': predicted('9:03'),
          '2394465|53': predicted('9:30'),
          '2314241|37': predicted('9:07'),
          '2314241|59': predicted('9:34'),
        }),
        input: { findAlternative: realFinder },
      });
      expect(brief(r.sent)).toEqual([
        '08:23:00 heads_up#0 2314240 leave 08:33:00',
        '08:25:30 update#0 2394465 leave 08:58:00 (canceled)',
      ]);
    });

    it('some in time: the one of those leaving latest, not an earlier bus that gets there sooner', () => {
      // 2314204 runs 8 min late (8:31 → NATSCI 8:57, door 9:00), still catchable at 8:25:30
      // (leave_at 8:26): soonest to the door, but it would send the student out at once, half
      // an hour early. The backup (on time, door 9:22) is in time and leaves at 8:47.
      const r = run('8:00', '8:26', {
        liveAt: after('8:25', {
          '2314240|37': { kind: 'canceled' },
          '2314204|31': predicted('8:31'),
          '2314204|53': predicted('8:57'),
        }),
        input: { findAlternative: realFinder },
      });
      expect(r.sent.at(-1)).toMatchObject({ bus: '2314205', leave: '08:47:00', urgent: false });
    });

    it('"I missed it" still takes the stored backup first', () => {
      // Only cancelled, skipped and broken transfers search again (the approved scope). With
      // live times 2394465 would get there sooner than the late backup.
      const r = run('8:00', '8:34', {
        liveAt: after('8:30', {
          '2314205|31': predicted('9:07'),
          '2314205|53': predicted('9:34'),
          '2394465|31': predicted('9:03'),
          '2394465|53': predicted('9:30'),
        }),
        input: { findAlternative: realFinder },
        actions: { '08:34:00': (s, w, i) => missed(s, w, i) },
      });
      expect(r.sent.at(-1)).toMatchObject({ reason: 'missed', bus: '2314205' });
    });
  });

  describe('Q36: the bus that stopped serving the stop is named by the time last told', () => {
    const cancelledAt840: StepInput = {
      now: at('8:40'),
      live: live({ '2314240|37': { kind: 'canceled' } }),
      headsUpMin: 10,
      quietHours: null,
      sentToday: 1,
    };
    const toldLate = (departAt: Temporal.Instant | null): MonitorState => ({
      ...INITIAL_STATE,
      phase: 'HEADS_UP_SENT',
      sent: 1,
      told: { leaveAt: at('8:45'), tripId: '2314240', departAt },
      confirming: '2314240',
    });

    it('cancelled after the student was told 8:50: named 8:50, not the timetabled 8:38', () => {
      const r = step(toldLate(at('8:50')), WATCH, cancelledAt840);
      expect(clock(r.message?.previous?.departAt)).toBe('08:38:00');
      expect(clock(r.message?.previousAt ?? undefined)).toBe('08:50:00');
    });

    it('a state saved before the field existed falls back to the timetable', () => {
      const r = step(toldLate(null), WATCH, cancelledAt840);
      expect(clock(r.message?.previousAt ?? undefined)).toBe('08:38:00');
    });

    it('only a delivered time counts as told: a held update keeps the last one delivered', () => {
      // Heads-up delivered at 8:23 (bus 8:38). The bus slips to 8:42 at 8:25, inside quiet
      // hours: the update is held, so the student still knows 8:38.
      const r = run('8:20', '8:26', {
        liveAt: after('8:25', { '2314240|37': predicted('8:42') }),
        actions: {
          '08:25:00': (s, w, i) =>
            step(s, w, { ...i, quietHours: { startSecs: hm(8, 24), endSecs: hm(8, 26) } }),
        },
      });
      expect(r.sent.map((m) => `${m.kind} ${m.held ?? 'sent'}`)).toEqual([
        'heads_up sent',
        'update quiet_hours',
      ]);
      expect(clock(r.state.told?.leaveAt)).toBe('08:37:00');
      expect(clock(r.state.told?.departAt ?? undefined)).toBe('08:38:00');
    });
  });
});
