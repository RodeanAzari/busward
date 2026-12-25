// Live monitoring of one outbound commute (CLAUDE.md §5.3–§5.5). Pure: the caller passes the
// time, the live feed and the stored state, and gets back the next state and at most one
// message. Sending, persistence and idempotency keys are the caller's (notifier) job; the
// message's (kind, sequence) is the key's tail (§5.4).

import {
  firstTrip,
  forecast,
  LEAVE_MARGIN_SECS,
  secs,
  viable,
  type Forecast,
  type Watch,
} from './forecast.ts';
import {
  emit,
  type MonitorState,
  type Phase,
  type StepInput,
  type StepResult,
  type UpdateReason,
} from './monitor-message.ts';

// The monitor's public surface is this module (`@busward/gtfs/monitor`); the split-out parts
// are re-exported here.
export {
  forecast,
  LEAVE_MARGIN_SECS,
  type BrokenReason,
  type Forecast,
  type Watch,
  type WatchLeg,
  type WatchOption,
} from './forecast.ts';
export {
  INITIAL_STATE,
  isQuiet,
  MAX_PER_COMMUTE,
  MAX_PER_DAY,
  type Message,
  type MessageKind,
  type MonitorState,
  type Phase,
  type QuietHours,
  type StepInput,
  type StepResult,
  type UpdateReason,
} from './monitor-message.ts';

/** §5.3: monitoring starts this long before the leave time. */
export const MONITOR_LEAD_SECS = 60 * 60;
/** §4.1: the poller reads the feed every 30 s, so the monitor steps that often. */
export const POLL_INTERVAL_SECS = 30;
/**
 * "Leave now" still goes out if leave_at passed since the last poll (a prediction can jump
 * earlier between two polls) and the bus can be caught at a run: leave_at at most one poll
 * interval plus the margin past. Only later is it too late (founder answer to Q32, 2026-12-03).
 */
export const LEAVE_NOW_GRACE_SECS = POLL_INTERVAL_SECS + LEAVE_MARGIN_SECS;
/** §5.4 hysteresis: an update only if leave_at moved at least this much (or the bus changed). */
export const HYSTERESIS_SECS = 3 * 60;
/**
 * When the bus stops working (cancelled, stop skipped, transfer broken), every catchable option
 * is checked on live times and the replacement is the one reaching the door soonest, not the
 * first one found (founder answer to Q38, 2026-12-03); if some reach it before class starts,
 * the one of those leaving latest (`better`). Other re-plans take the stored backup first.
 */
const SEARCH_LIVE: ReadonlySet<UpdateReason> = new Set(['canceled', 'skipped', 'transfer']);
/** Default: with no sign of the bus leaving, a commute is done this long after its departure. */
export const DONE_AFTER_SECS = 5 * 60;
/**
 * A re-plan also considers buses timetabled to leave up to this long ago: a late bus can still
 * be caught (2026-12-02: route 02 ran up to 97 min late). Each is checked against live data.
 */
const LATE_LOOKBACK_SECS = 30 * 60;
/**
 * How many alternatives to try. Looking back means the first few are often buses that have
 * gone; cancelled ones are skipped the same way.
 */
const MAX_ALTERNATIVES = 12;

const ACTIVE_BEFORE_LEAVE: readonly Phase[] = ['MONITORING', 'HEADS_UP_SENT', 'REPLANNED'];

/** One monitoring tick for one commute (§5.3). Call it on every poll. */
export function step(state: MonitorState, watch: Watch, input: StepInput): StepResult {
  const { now } = input;
  const unchanged = { state, watch, message: null };
  if (state.phase === 'DONE' || state.phase === 'EXPIRED') return unchanged;

  const f = forecast(watch.primary, input.live);
  let s = state;
  if (s.phase === 'PLANNED') {
    if (secs(f.leaveAt, now) > MONITOR_LEAD_SECS) return unchanged;
    s = { ...s, phase: 'MONITORING' };
  }

  if (s.phase === 'LEAVE_SENT') {
    const gone =
      (f.broken?.reason === 'passed' && f.broken.leg === 0) ||
      secs(now, f.departAt) > DONE_AFTER_SECS;
    if (gone) return { state: { ...s, phase: 'DONE' }, watch, message: null };
  } else if (Temporal.Instant.compare(now, watch.classStartAt) >= 0) {
    // Never alerted in time (e.g. the server was down): too late to help, say nothing.
    return { state: { ...s, phase: 'EXPIRED' }, watch, message: null };
  }

  // §5.3 re-plan triggers. LTC's feed sometimes jumps for a single 30 s snapshot and comes
  // back (2026-12-02: a route 104 trip moved 10 min for one snapshot), and a switch is never
  // undone, so a trigger must fire on two polls in a row for the same bus. Meanwhile nothing
  // is sent: no alert about a bus that may be gone. "I missed it" (the student) is immediate.
  const trigger = replanTrigger(s, watch, f, input);
  const bus = firstTrip(watch.primary);
  if (trigger !== null) {
    if (s.confirming === bus) return switchBus(s, watch, input, trigger);
    return { state: { ...s, confirming: bus }, watch, message: null };
  }
  if (s.confirming !== null) s = { ...s, confirming: null };

  const backup = watch.backup && forecast(watch.backup, input.live);
  // Offer a backup only while the student can still catch it: one whose bus has gone (or, with
  // no live data, whose timetabled leave time has passed) is no backup at all.
  const usableBackup = backup && viable(backup, now) ? backup : null;
  if (ACTIVE_BEFORE_LEAVE.includes(s.phase) && Temporal.Instant.compare(now, f.leaveAt) >= 0) {
    return emit(s, watch, input, 'leave_now', null, f, usableBackup, 'LEAVE_SENT');
  }
  if (s.phase === 'MONITORING' && secs(f.leaveAt, now) <= input.headsUpMin * 60) {
    return emit(s, watch, input, 'heads_up', null, f, usableBackup, 'HEADS_UP_SENT');
  }
  if (s.told !== null && moved(s.told, f)) {
    return emit(s, watch, input, 'update', 'moved', f, usableBackup, s.phase);
  }
  return { state: s, watch, message: null };
}

/** Why the primary should be replaced on this poll (§5.3), or null if it still works. */
function replanTrigger(
  s: MonitorState,
  watch: Watch,
  f: Forecast,
  input: StepInput,
): UpdateReason | null {
  const { now } = input;
  if (f.broken !== null) return f.broken.reason;
  if (s.phase !== 'LEAVE_SENT' && secs(now, f.leaveAt) > LEAVE_NOW_GRACE_SECS) return 'too_late';
  if (Temporal.Instant.compare(f.doorArrivalAt, watch.classStartAt) > 0 && watch.backup) {
    const b = forecast(watch.backup, input.live);
    if (viable(b, now) && Temporal.Instant.compare(b.doorArrivalAt, f.doorArrivalAt) < 0) {
      return 'late';
    }
  }
  return null;
}

/**
 * Is `a` a better replacement than `b` (Q38)? The sooner arrival at the door, except that of two
 * both there before class starts, the one leaving later (no reason to send the student out
 * early). Ties keep `b`, the one found first.
 */
function better(a: Forecast, b: Forecast, classStartAt: Temporal.Instant): boolean {
  const inTime = (f: Forecast) => Temporal.Instant.compare(f.doorArrivalAt, classStartAt) <= 0;
  if (inTime(a) && inTime(b)) return Temporal.Instant.compare(a.leaveAt, b.leaveAt) > 0;
  return Temporal.Instant.compare(a.doorArrivalAt, b.doorArrivalAt) < 0;
}

/** "I missed it" (§5.3): move to the backup or search again from now, and say so once. */
export function missed(state: MonitorState, watch: Watch, input: StepInput): StepResult {
  if (state.phase === 'DONE' || state.phase === 'EXPIRED') {
    // The button can come after the bus has gone; re-plan anyway.
    return switchBus({ ...state, phase: 'LEAVE_SENT' }, watch, input, 'missed');
  }
  return switchBus(state, watch, input, 'missed');
}

const moved = (told: NonNullable<MonitorState['told']>, f: Forecast) =>
  told.tripId !== firstTrip(f.option) || Math.abs(secs(f.leaveAt, told.leaveAt)) >= HYSTERESIS_SECS;

/**
 * Move to the backup (or search again) for `reason` and say so once, as "I missed it" and a
 * confirmed re-plan trigger do. Exported for the position check (position.ts).
 */
export function switchBus(
  s: MonitorState,
  watch: Watch,
  input: StepInput,
  reason: UpdateReason,
): StepResult {
  const { now } = input;
  // Whatever was being confirmed was about the bus being replaced.
  s = { ...s, confirming: null };
  const previous = forecast(watch.primary, input.live);
  const told = s.told;
  const previousAt =
    told !== null && told.tripId === firstTrip(watch.primary) && !previous.live
      ? (told.departAt ?? previous.departAt)
      : previous.departAt;
  // Buses that cannot be the replacement's backup: the old one, and any found not viable.
  const exclude = new Set([firstTrip(watch.primary)]);
  // Buses already looked at, so the search moves on to the next.
  const seen = new Set(exclude);
  const compare = SEARCH_LIVE.has(reason);
  let next: Forecast | null = null;
  let candidate = watch.backup;
  // A late bus is swapped only for the stored backup, and only if it arrives earlier.
  const tries = reason === 'late' ? 1 : MAX_ALTERNATIVES;
  for (let i = 0; i < tries; i++) {
    if (candidate === null) {
      if (reason === 'late' || input.findAlternative === undefined) break;
      candidate = input.findAlternative(now.subtract({ seconds: LATE_LOOKBACK_SECS }), seen);
      if (candidate === null) break;
    }
    const trip = firstTrip(candidate);
    if (!seen.has(trip)) {
      seen.add(trip);
      const c = forecast(candidate, input.live);
      if (!viable(c, now)) exclude.add(trip);
      else if (next === null || better(c, next, watch.classStartAt)) {
        next = c;
        if (!compare) break;
      }
    }
    candidate = null;
  }

  if (next === null) {
    // Nothing gets there now. Tell the student once, unless the class has started.
    const state = { ...s, phase: 'EXPIRED' as const };
    if (Temporal.Instant.compare(now, watch.classStartAt) >= 0) {
      return { state, watch, message: null };
    }
    return emit(s, watch, input, 'no_route', reason, null, null, 'EXPIRED', false, {
      previous,
      previousAt,
    });
  }

  exclude.add(firstTrip(next.option));
  const backupOption = input.findAlternative?.(next.departAt.add({ seconds: 1 }), exclude) ?? null;
  const newWatch: Watch = { ...watch, primary: next.option, backup: backupOption };
  const backup = backupOption && forecast(backupOption, input.live);

  if (s.told === null && reason !== 'missed') {
    // Nothing said yet about the old bus: switch quietly and alert for the new one as usual.
    return step({ ...s, phase: 'MONITORING' }, newWatch, input);
  }
  const leaveNow = Temporal.Instant.compare(now, next.leaveAt) >= 0;
  return emit(
    s,
    newWatch,
    input,
    'update',
    reason,
    next,
    backup && viable(backup, now) ? backup : null,
    leaveNow ? 'LEAVE_SENT' : 'REPLANNED',
    leaveNow,
    { previous, previousAt },
  );
}
