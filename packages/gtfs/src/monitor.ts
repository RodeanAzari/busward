// Live monitoring of one outbound commute (CLAUDE.md §5.3–§5.5). Pure: the caller passes the
// time, the live feed and the stored state, and gets back the next state and at most one
// message. Sending, persistence and idempotency keys are the caller's (notifier) job; the
// message's (kind, sequence) is the key's tail (§5.4).

import { expectedDeparture, type LiveIndex } from './live.ts';
import { MIN_TRANSFER_SECS } from './search.ts';

/** §5.3: monitoring starts this long before the leave time. */
export const MONITOR_LEAD_SECS = 60 * 60;
/** §5.3: leave_at = predicted departure − walk − this margin. */
export const LEAVE_MARGIN_SECS = 60;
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
/** §5.4 caps. */
export const MAX_PER_COMMUTE = 4;
export const MAX_PER_DAY = 12;
/**
 * Switches away from a bus the student can no longer take are always delivered, outside both
 * caps (quiet hours still apply), so a cap never hides that the bus they were told about is
 * gone (founder answer to Q37, 2026-12-03). Other updates ("moved", "late") stay capped.
 */
const UNCAPPED: ReadonlySet<UpdateReason> = new Set([
  'canceled',
  'skipped',
  'transfer',
  'passed',
  'too_late',
  'missed',
]);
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

export interface WatchLeg {
  readonly tripId: string;
  readonly routeId: string;
  readonly serviceDate: Temporal.PlainDate;
  readonly fromStopId: string;
  readonly toStopId: string;
  readonly fromSeq: number;
  readonly toSeq: number;
  /** Scheduled. */
  readonly departAt: Temporal.Instant;
  readonly arriveAt: Temporal.Instant;
}
/** The parts of a planned option the monitor needs (a PlannedOption fits). */
export interface WatchOption {
  readonly legs: readonly WatchLeg[];
  readonly from: { readonly stopId: string; readonly walkMin: number };
  readonly to: { readonly stopId: string; readonly walkMin: number };
}
export interface Watch {
  readonly primary: WatchOption;
  readonly backup: WatchOption | null;
  readonly classStartAt: Temporal.Instant;
}

export type BrokenReason = 'canceled' | 'skipped' | 'transfer' | 'passed';

export interface Forecast {
  readonly option: WatchOption;
  /** First bus at the home stop: live when `live`, else scheduled. */
  readonly departAt: Temporal.Instant;
  readonly leaveAt: Temporal.Instant;
  readonly doorArrivalAt: Temporal.Instant;
  /** First departure minus its scheduled time. */
  readonly delaySecs: number;
  /** True only when the first departure comes from a live prediction (§5.5). */
  readonly live: boolean;
  /** Why this option no longer works, and on which leg; null when it does. */
  readonly broken: { readonly reason: BrokenReason; readonly leg: number } | null;
}

const secs = (a: Temporal.Instant, b: Temporal.Instant) => a.since(b).total('seconds');
const firstTrip = (o: WatchOption) => o.legs[0]?.tripId ?? '';

/** §5.3: predicted times for an option, and whether it still works. */
export function forecast(option: WatchOption, live: LiveIndex): Forecast {
  const first = option.legs[0];
  if (first === undefined) throw new Error('forecast: an option needs at least one leg');
  let broken: Forecast['broken'] = null;
  let isLive = false;
  let departAt = first.departAt;
  let prevArrive: Temporal.Instant | null = null;
  let lastArrive = first.arriveAt;

  for (const [i, leg] of option.legs.entries()) {
    const dep = live.at(leg.tripId, leg.serviceDate, leg.fromSeq, leg.fromStopId);
    let depAt = leg.departAt;
    if (dep.kind === 'predicted') {
      depAt = expectedDeparture(
        { time: dep.departAt, scheduled: dep.departScheduledAt },
        leg.departAt,
      );
      if (i === 0) isLive = true;
    } else if (dep.kind === 'canceled' || dep.kind === 'skipped') {
      broken ??= { reason: dep.kind, leg: i };
    } else if (dep.kind === 'passed') {
      broken ??= { reason: i === 0 ? 'passed' : 'transfer', leg: i };
    }
    if (prevArrive !== null && secs(depAt, prevArrive) < MIN_TRANSFER_SECS) {
      broken ??= { reason: 'transfer', leg: i };
    }

    const arr = live.at(leg.tripId, leg.serviceDate, leg.toSeq, leg.toStopId);
    if (arr.kind === 'skipped') broken ??= { reason: 'skipped', leg: i };
    // No prediction for the alighting stop: carry the boarding stop's delay forward.
    const arrAt =
      arr.kind === 'predicted'
        ? arr.arriveAt
        : leg.arriveAt.add({ seconds: secs(depAt, leg.departAt) });

    if (i === 0) departAt = depAt;
    prevArrive = arrAt;
    lastArrive = arrAt;
  }

  return {
    option,
    departAt,
    leaveAt: departAt.subtract({ seconds: option.from.walkMin * 60 + LEAVE_MARGIN_SECS }),
    doorArrivalAt: lastArrive.add({ seconds: option.to.walkMin * 60 }),
    delaySecs: Math.round(secs(departAt, first.departAt)),
    live: isLive,
    broken,
  };
}

/** Can the student still make this option? (Not broken, and not too late to walk to it.) */
const viable = (f: Forecast, now: Temporal.Instant) =>
  f.broken === null && secs(now, f.leaveAt) <= LEAVE_MARGIN_SECS;

export type Phase =
  'PLANNED' | 'MONITORING' | 'HEADS_UP_SENT' | 'REPLANNED' | 'LEAVE_SENT' | 'DONE' | 'EXPIRED';

export type MessageKind = 'heads_up' | 'leave_now' | 'update' | 'no_route';

export interface MonitorState {
  readonly phase: Phase;
  /** Capped pushes delivered for this commute; held and uncapped (UNCAPPED) ones do not count. */
  readonly sent: number;
  /** Messages produced so far per kind (held ones too): the next one's sequence. */
  readonly counts: Readonly<Record<MessageKind, number>>;
  /** The leave time and bus the student was last told about; null before the first alert. */
  readonly told: {
    readonly leaveAt: Temporal.Instant;
    readonly tripId: string;
    /**
     * That bus's departure as last delivered to the student; null when none was (held), or in
     * states saved before this field existed. Names the bus once it stops serving the stop.
     */
    readonly departAt: Temporal.Instant | null;
    /**
     * The walk to the stop, from the student's position, behind that leave time; null or absent
     * when it came from the set walk minutes. Set by `stepWithPosition` (position.ts).
     */
    readonly positionWalkMin?: number | null;
  } | null;
  /**
   * The bus (first trip) a re-plan trigger fired for on the last poll, waiting for a second
   * poll to confirm it; null when none did. See `step`.
   */
  readonly confirming: string | null;
}

export const INITIAL_STATE: MonitorState = {
  phase: 'PLANNED',
  sent: 0,
  counts: { heads_up: 0, leave_now: 0, update: 0, no_route: 0 },
  told: null,
  confirming: null,
};

export type UpdateReason = BrokenReason | 'moved' | 'late' | 'too_late' | 'missed';

export interface Message {
  readonly kind: MessageKind;
  readonly sequence: number;
  /** Time-sensitive (§5.4): a leave now, or an update that means leave now. */
  readonly urgent: boolean;
  readonly reason: UpdateReason | null;
  /** The bus to take; null for no_route. */
  readonly trip: Forecast | null;
  readonly backup: Forecast | null;
  /** For a switch or no_route: the bus that stopped working (or was missed). */
  readonly previous: Forecast | null;
  /**
   * The departure to name `previous` by: the one last told to the student when the feed has no
   * live time for it any more (a skipped or cancelled stop has none; founder answer to Q36,
   * 2026-12-03), else its forecast departure. Null when there is no `previous`.
   */
  readonly previousAt: Temporal.Instant | null;
  /**
   * "Leave now" already went out for this bus: an update then gives the bus's new time, not a
   * leave time that has passed (founder answer to Q35, 2026-12-03).
   */
  readonly leaveSent: boolean;
  /** Not to be delivered (logged only): quiet hours or a cap (§5.4). */
  readonly held: 'quiet_hours' | 'cap' | null;
}

export interface QuietHours {
  /** Seconds after local midnight; the window may wrap midnight. */
  readonly startSecs: number;
  readonly endSecs: number;
}

export interface StepInput {
  readonly now: Temporal.Instant;
  /** NO_LIVE when the feed is stale or down (§5.5). */
  readonly live: LiveIndex;
  readonly headsUpMin: number;
  readonly quietHours: QuietHours | null;
  /** Pushes delivered to this device today, all commutes. */
  readonly sentToday: number;
  /**
   * The option arriving earliest among those leaving at or after `after` whose first bus is
   * not in `exclude` (from the schedule); null if none. Omitted: only the stored backup is used.
   */
  readonly findAlternative?: (
    after: Temporal.Instant,
    exclude: ReadonlySet<string>,
  ) => WatchOption | null;
}

export interface StepResult {
  readonly state: MonitorState;
  /** Changed when the commute moved to another bus. */
  readonly watch: Watch;
  readonly message: Message | null;
}

const localSecs = (at: Temporal.Instant) => {
  const t = at.toZonedDateTimeISO('America/Toronto');
  return t.hour * 3600 + t.minute * 60 + t.second;
};
const inWindow = (s: number, q: QuietHours) =>
  q.startSecs <= q.endSecs ? s >= q.startSecs && s < q.endSecs : s >= q.startSecs || s < q.endSecs;

/** §5.4: quiet hours hold everything except alerts for an item starting within them. */
export function isQuiet(
  now: Temporal.Instant,
  classStartAt: Temporal.Instant,
  q: QuietHours | null,
) {
  return q !== null && inWindow(localSecs(now), q) && !inWindow(localSecs(classStartAt), q);
}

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

function emit(
  s: MonitorState,
  watch: Watch,
  input: StepInput,
  kind: MessageKind,
  reason: UpdateReason | null,
  trip: Forecast | null,
  backup: Forecast | null,
  phase: Phase,
  urgent = kind === 'leave_now',
  replaced: { previous: Forecast; previousAt: Temporal.Instant } | null = null,
): StepResult {
  // Keep one push for "leave now" until it has gone out, so updates cannot use it up.
  const reserve = kind !== 'leave_now' && s.counts.leave_now === 0 && phase !== 'EXPIRED' ? 1 : 0;
  const capped = reason === null || !UNCAPPED.has(reason);
  const held = isQuiet(input.now, watch.classStartAt, input.quietHours)
    ? 'quiet_hours'
    : capped && (s.sent + reserve >= MAX_PER_COMMUTE || input.sentToday >= MAX_PER_DAY)
      ? 'cap'
      : null;
  const message: Message = {
    kind,
    sequence: s.counts[kind],
    urgent,
    reason,
    trip,
    backup,
    held,
    previous: replaced?.previous ?? null,
    previousAt: replaced?.previousAt ?? null,
    leaveSent: s.phase === 'LEAVE_SENT',
  };
  const tripId = trip === null ? '' : firstTrip(trip.option);
  const state: MonitorState = {
    phase,
    sent: s.sent + (held === null && capped ? 1 : 0),
    counts: { ...s.counts, [kind]: s.counts[kind] + 1 },
    // Held messages count as told, so the next tick does not retry them every 30 s; but only a
    // delivered departure is one the student has heard.
    told:
      trip === null
        ? s.told
        : {
            leaveAt: trip.leaveAt,
            tripId,
            departAt:
              held === null ? trip.departAt : s.told?.tripId === tripId ? s.told.departAt : null,
          },
    confirming: s.confirming,
  };
  return { state, watch, message };
}
