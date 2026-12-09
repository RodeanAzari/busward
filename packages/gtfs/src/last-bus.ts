// The last-bus warning (CLAUDE.md §2.4 F7, Phase 2; DECISIONS 2026-12-08): on a day the
// student is on campus late, one push shortly before tonight's last bus home leaves. Pure, like
// return-alert.ts: the planned return, the feed and the time in; what to do now out. It keeps no
// state of its own: the caller sends at most once per return commute, enforced by
// notification_log's (plan, 'return', 1) key, and asks on every poll until it has sent or the
// last bus is long gone.

import {
  forecast,
  isQuiet,
  MAX_PER_DAY,
  type Forecast,
  type StepInput,
  type WatchOption,
} from './monitor.ts';
import { NO_LIVE } from './live.ts';

/**
 * Default: "on campus late" means tonight's last bus home leaves (scheduled leave-by) at most
 * this long after the block's last class ends. Later than that, the student has almost surely
 * gone home on an earlier bus, and a warning would be noise.
 */
export const LAST_BUS_MAX_GAP_SECS = 120 * 60;
/**
 * Default: and at least this long after it. Closer than that, the trip-home digest (sent 10 min
 * before the class ends) already names the last bus with "leave by" (LAST_BUS_WARN_SECS), and a
 * second push would come within minutes of the first.
 */
export const LAST_BUS_MIN_GAP_SECS = 30 * 60;
/** Default: the warning goes out this long before the (live) leave-by time. */
export const LAST_BUS_LEAD_SECS = 15 * 60;
/** The push is worthless once the student can no longer make the bus: TTL floor and ceiling. */
export const LAST_BUS_MIN_TTL_SECS = 60;
export const LAST_BUS_MAX_TTL_SECS = 15 * 60;

/** The parts of a planned return the warning needs (a PLANNED ReturnPlan fits). */
export interface LastBusWatch {
  /** When the block's last class ends. */
  readonly readyAt: Temporal.Instant;
  readonly lastBus: WatchOption;
}

export interface LastBusMessage {
  /** Shares the return commute's slot: (plan, 'return', 1); the digest is sequence 0. */
  readonly kind: 'return';
  readonly sequence: 1;
  readonly trip: Forecast;
  /** False when the bus is cancelled, skipped, its transfer broken, or gone early. */
  readonly ok: boolean;
  /** Not to be delivered (logged only): quiet hours or the daily cap (§5.4). */
  readonly held: 'quiet_hours' | 'cap' | null;
  /** How long the push may wait for delivery: until the leave-by time, within the bounds. */
  readonly ttlSecs: number;
}

export type LastBusStep =
  /** Not yet: ask again on the next poll. */
  | { readonly action: 'wait' }
  /**
   * Nothing to send now. `not_late` and `digest_covers` never change (timetable only);
   * `too_late` (past the leave-by time) can, if the bus is then predicted later.
   */
  | { readonly action: 'none'; readonly why: 'not_late' | 'digest_covers' | 'too_late' }
  | { readonly action: 'send'; readonly message: LastBusMessage };

export type LastBusInput = Pick<StepInput, 'now' | 'live' | 'quietHours' | 'sentToday'>;

const secs = (a: Temporal.Instant, b: Temporal.Instant) => a.since(b).total('seconds');

/**
 * Is this a late day? Judged on the timetable alone (not live data), so the answer cannot flip
 * between polls: the scheduled leave-by of the last bus minus the end of the last class.
 */
export function lateEnough(plan: LastBusWatch): 'late' | 'not_late' | 'digest_covers' {
  const gap = secs(forecast(plan.lastBus, NO_LIVE).leaveAt, plan.readyAt);
  if (gap > LAST_BUS_MAX_GAP_SECS) return 'not_late';
  if (gap < LAST_BUS_MIN_GAP_SECS) return 'digest_covers';
  return 'late';
}

/** One poll for one return commute whose warning has not been sent. */
export function stepLastBus(plan: LastBusWatch, input: LastBusInput): LastBusStep {
  const late = lateEnough(plan);
  if (late !== 'late') return { action: 'none', why: late };

  const { now } = input;
  const trip = forecast(plan.lastBus, input.live);
  // Live where the feed predicts the first bus, else the timetable (also for a cancelled one).
  const leaveBy = trip.leaveAt;
  const fireAt = leaveBy.subtract({ seconds: LAST_BUS_LEAD_SECS });
  // Never before the class has ended (a bus running early): until then the digest speaks.
  if (Temporal.Instant.compare(now, fireAt) < 0 || Temporal.Instant.compare(now, plan.readyAt) < 0)
    return { action: 'wait' };
  // Past the leave-by time (the server was down, or the bus already went as planned): a late
  // warning would point to a bus the student can no longer catch.
  if (Temporal.Instant.compare(now, leaveBy) > 0) return { action: 'none', why: 'too_late' };

  const held = isQuiet(now, plan.readyAt, input.quietHours)
    ? 'quiet_hours'
    : input.sentToday >= MAX_PER_DAY
      ? 'cap'
      : null;
  const ttl = Math.ceil(secs(leaveBy, now));
  return {
    action: 'send',
    message: {
      kind: 'return',
      sequence: 1,
      trip,
      ok: trip.broken === null,
      held,
      ttlSecs: Math.min(LAST_BUS_MAX_TTL_SECS, Math.max(LAST_BUS_MIN_TTL_SECS, ttl)),
    },
  };
}
