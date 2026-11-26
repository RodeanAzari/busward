// The trip-home digest (CLAUDE.md §2.4 Phase 1 #6, §5.4–§5.5): one push shortly before the
// block's last class ends with the next buses home, from live data where there is any, and
// tonight's last bus. Pure, like monitor.ts: stored state, the plan, the feed and the time in;
// next state and at most one message out. The caller persists and sends.

import { RETURN_OPTIONS } from './choose.ts';
import {
  forecast,
  isQuiet,
  LEAVE_MARGIN_SECS,
  MAX_PER_DAY,
  type Forecast,
  type StepInput,
  type WatchOption,
} from './monitor.ts';

/** Default: the digest goes out this long before the last class ends. */
export const RETURN_LEAD_SECS = 10 * 60;
/** Default: first seen later than this after the class ends, the digest is not sent at all. */
export const RETURN_GRACE_SECS = 5 * 60;
/** Default: flag tonight's last bus when it leaves within this of the class end. */
export const LAST_BUS_WARN_SECS = 60 * 60;
/** How many extra options to ask the finder for when planned buses turn out broken. */
const MAX_LOOKUPS = 6;

/** The parts of a planned return the digest needs (a PLANNED ReturnPlan fits). */
export interface ReturnWatch {
  /** When the block's last class ends. */
  readonly readyAt: Temporal.Instant;
  readonly next: readonly WatchOption[];
  readonly lastBus: WatchOption;
}

export type ReturnPhase = 'PLANNED' | 'DONE' | 'EXPIRED';

export interface ReturnState {
  readonly phase: ReturnPhase;
}

export const INITIAL_RETURN_STATE: ReturnState = { phase: 'PLANNED' };

export interface ReturnMessage {
  readonly kind: 'return';
  /** One digest per return commute, so always 0 (the §5.4 key is (plan, 'return', 0)). */
  readonly sequence: 0;
  /** Never time-sensitive (§5.4: only "leave now" is). */
  readonly urgent: false;
  readonly readyAt: Temporal.Instant;
  /** Up to RETURN_OPTIONS buses the student can still catch, by arrival home. Empty: none. */
  readonly options: readonly Forecast[];
  readonly lastBus: {
    readonly trip: Forecast;
    /** False when cancelled, skipped or gone (then `trip.broken` says why). */
    readonly ok: boolean;
    /** Leaves within LAST_BUS_WARN_SECS of the class end: "leave by then". */
    readonly soon: boolean;
  };
  /** Not to be delivered (logged only): quiet hours or the daily cap (§5.4). */
  readonly held: 'quiet_hours' | 'cap' | null;
}

export type ReturnInput = Pick<
  StepInput,
  'now' | 'live' | 'quietHours' | 'sentToday' | 'findAlternative'
>;

export interface ReturnResult {
  readonly state: ReturnState;
  readonly message: ReturnMessage | null;
}

const secs = (a: Temporal.Instant, b: Temporal.Instant) => a.since(b).total('seconds');
const firstTrip = (o: WatchOption) => o.legs[0]?.tripId ?? '';
const later = (a: Temporal.Instant, b: Temporal.Instant) =>
  Temporal.Instant.compare(a, b) >= 0 ? a : b;

/** Can the student, out of class at `readyAt`, still catch this bus? */
const catchable = (f: Forecast, now: Temporal.Instant, readyAt: Temporal.Instant) =>
  f.broken === null && secs(later(now, readyAt), f.leaveAt) <= LEAVE_MARGIN_SECS;

/** One tick for one return commute. Call it on every poll. */
export function stepReturn(
  state: ReturnState,
  plan: ReturnWatch,
  input: ReturnInput,
): ReturnResult {
  const { now } = input;
  if (state.phase !== 'PLANNED') return { state, message: null };
  if (secs(plan.readyAt, now) > RETURN_LEAD_SECS) return { state, message: null };
  if (secs(now, plan.readyAt) > RETURN_GRACE_SECS) {
    // Never sent in time (e.g. the server was down): no late digest.
    return { state: { phase: 'EXPIRED' }, message: null };
  }

  const options = pick(plan, input);
  const last = forecast(plan.lastBus, input.live);
  const lastOk = catchable(last, now, plan.readyAt);
  const held = isQuiet(now, plan.readyAt, input.quietHours)
    ? 'quiet_hours'
    : input.sentToday >= MAX_PER_DAY
      ? 'cap'
      : null;
  return {
    // Held messages are logged and count as done, so they are not retried every 30 s.
    state: { phase: 'DONE' },
    message: {
      kind: 'return',
      sequence: 0,
      urgent: false,
      readyAt: plan.readyAt,
      options,
      lastBus: {
        trip: last,
        ok: lastOk,
        soon: lastOk && secs(last.departAt, plan.readyAt) <= LAST_BUS_WARN_SECS,
      },
      held,
    },
  };
}

/** The planned buses still catchable, topped up from the finder, best arrival first. */
function pick(plan: ReturnWatch, input: ReturnInput): Forecast[] {
  const { now, live } = input;
  const seen = new Set<string>();
  const ok: Forecast[] = [];
  const consider = (o: WatchOption) => {
    seen.add(firstTrip(o));
    const f = forecast(o, live);
    if (catchable(f, now, plan.readyAt)) ok.push(f);
  };
  for (const o of plan.next) if (!seen.has(firstTrip(o))) consider(o);

  const from = later(now, plan.readyAt);
  for (let i = 0; i < MAX_LOOKUPS && ok.length < RETURN_OPTIONS; i++) {
    const o = input.findAlternative?.(from, seen) ?? null;
    if (o === null || seen.has(firstTrip(o))) break;
    consider(o);
  }
  return ok
    .sort(
      (a, b) =>
        Temporal.Instant.compare(a.doorArrivalAt, b.doorArrivalAt) ||
        Temporal.Instant.compare(b.departAt, a.departAt),
    )
    .slice(0, RETURN_OPTIONS);
}
