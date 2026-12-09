// Monitor state, the messages it produces, and the delivery rules applied to each message:
// quiet hours and the per-commute and per-day caps (CLAUDE.md §5.4).

import type { LiveIndex } from './live.ts';
import type { WeatherBuffer } from './weather.ts';
import {
  firstTrip,
  type BrokenReason,
  type Forecast,
  type Watch,
  type WatchOption,
} from './forecast.ts';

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
    /**
     * The weather buffer behind that alert, fixed for the rest of the commute; null or absent
     * when there was none. Set by `stepWithWeather` (weather.ts).
     */
    readonly weather?: WeatherBuffer | null;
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

export function emit(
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
