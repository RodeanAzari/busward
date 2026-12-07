// Live re-planning from where the student is (founder decision 2026-12-07: the first slice of
// Ride mode, CLAUDE.md §2.4 Phase 3, at the "While using" level). While the app is open around a
// trip, the phone sends its position; while a fresh one exists, the monitor uses the walk from
// it to the boarding stop instead of the set walk minutes (§4.5 estimate: straight line × 1.3 ÷
// 80 m/min, rounded up), so leave_at = predicted departure − that walk − 1 min. Without a
// fresh position everything is as in monitor.ts. Pure: the caller passes the time and position.
//
// Three rules keep a moving phone from producing wrong or repeated alerts:
// - Walking towards the stop shortens the walk minute by minute, which would move the leave time
//   later on every poll. So for the bus the student was last told about, a position can make
//   the walk longer (leave earlier) but never shorter than the walk behind that alert, and when
//   positions stop the walk stays as told. §5.4 hysteresis (≥ 3 min) then absorbs GPS jitter.
// - Once the bus has left the boarding stop, a position says nothing: the student may be on
//   it, moving away from the stop. Positions are ignored from then on (no boarding detection
//   yet).
// - If the position shows the student cannot reach the stop before the bus (leave_at by the
//   walk from the position more than a minute before the fix was taken), switch to the backup
//   and say so once, as "I missed it" does (§2.4 "If the student will miss the bus"). Judged at
//   the fix's time, not now, because the student keeps walking after the phone stops sending.
//   Like the other re-plan triggers it must hold twice in a row, and on two different fixes,
//   so one bad fix cannot switch the bus.

import { distanceM, walkMinutes, type LatLon } from './geo.ts';
import type { LiveIndex } from './live.ts';
import {
  forecast,
  LEAVE_MARGIN_SECS,
  step,
  switchBus,
  type MonitorState,
  type Phase,
  type StepInput,
  type StepResult,
  type Watch,
  type WatchOption,
} from './monitor.ts';

/** A position counts only if recorded within this long… */
export const POSITION_MAX_AGE_SECS = 120;
/** …and at least this accurate (metres, the platform's horizontal accuracy). */
export const POSITION_MAX_ACCURACY_M = 100;

export interface TripPosition extends LatLon {
  readonly accuracyM: number;
  readonly recordedAt: Temporal.Instant;
}

export interface PositionContext {
  /** The latest position the phone sent for this commute, if any. */
  readonly position: TripPosition | null;
  /** A stop's coordinates from the static feed; undefined if unknown. */
  readonly stopAt: (stopId: string) => LatLon | undefined;
}

/** Phases in which a position can switch the bus. */
const POSITION_PHASES: readonly Phase[] = [
  'MONITORING',
  'HEADS_UP_SENT',
  'REPLANNED',
  'LEAVE_SENT',
];
/** Marks a `MonitorState.confirming` value set by the position check. */
const POSITION_CONFIRM_PREFIX = 'position:';

const secs = (a: Temporal.Instant, b: Temporal.Instant) => a.since(b).total('seconds');
const firstTrip = (o: WatchOption) => o.legs[0]?.tripId ?? '';

/** Fresh enough and accurate enough to plan from. A small clock skew ahead is tolerated. */
export function isFresh(p: TripPosition, now: Temporal.Instant): boolean {
  return p.accuracyM <= POSITION_MAX_ACCURACY_M && secs(now, p.recordedAt) <= POSITION_MAX_AGE_SECS;
}

/**
 * The position to plan from now: fresh, and the primary bus not yet gone from the boarding stop
 * (after that the student may be aboard). Null otherwise.
 */
function usablePosition(
  ctx: PositionContext,
  watch: Pick<Watch, 'primary'>,
  now: Temporal.Instant,
  live: LiveIndex,
): TripPosition | null {
  const p = ctx.position;
  if (p === null || !isFresh(p, now)) return null;
  if (Temporal.Instant.compare(now, forecast(watch.primary, live).departAt) >= 0) return null;
  return p;
}

/** Walking minutes from `p` to the option's boarding stop; null if the stop is unknown. */
function walkFrom(p: LatLon, o: WatchOption, ctx: PositionContext): number | null {
  const stop = ctx.stopAt(o.from.stopId);
  return stop === undefined ? null : walkMinutes(distanceM(p, stop));
}

/**
 * The walk from a usable position to the primary's boarding stop ("You're 6 min from your
 * stop"), or null: no fresh position, the bus has left, or the stop is unknown.
 */
export function positionWalkMin(
  ctx: PositionContext,
  watch: Pick<Watch, 'primary'>,
  now: Temporal.Instant,
  live: LiveIndex,
): number | null {
  const p = usablePosition(ctx, watch, now, live);
  return p === null ? null : walkFrom(p, watch.primary, ctx);
}

/** The options of a watch (GET /v1/today has no class start to hand). */
type Options = Pick<Watch, 'primary' | 'backup'>;

interface Adjusted<W extends Options> {
  readonly watch: W;
  /** Gives an option the walk it gets now (for the alternative finder's options too). */
  readonly adjust: (o: WatchOption) => WatchOption;
  /** Adjusted option → the option as stored (with the set walk). */
  readonly originals: Map<WatchOption, WatchOption>;
  /** First trip → walk minutes taken from a position (now or as last told). */
  readonly fromPosition: Map<string, number>;
  /** True when no walk came from a position: the watch is the one passed in. */
  readonly untouched: boolean;
}

function adjustWatch<W extends Options>(
  state: MonitorState,
  watch: W,
  ctx: PositionContext,
  p: TripPosition | null,
): Adjusted<W> {
  const originals = new Map<WatchOption, WatchOption>();
  const fromPosition = new Map<string, number>();
  const told = state.told;

  const walkFor = (o: WatchOption): { walk: number; position: boolean } => {
    const isTold = told !== null && told.tripId === firstTrip(o);
    const toldPosition = isTold ? (told.positionWalkMin ?? null) : null;
    const raw = p === null ? null : walkFrom(p, o, ctx);
    if (raw === null) {
      // No position now: keep the walk the last alert for this bus was based on.
      return toldPosition === null
        ? { walk: o.from.walkMin, position: false }
        : { walk: toldPosition, position: true };
    }
    if (!isTold) return { walk: raw, position: true };
    // The told bus: never shorter than the walk behind that alert.
    const floor = toldPosition ?? o.from.walkMin;
    return raw >= floor
      ? { walk: raw, position: true }
      : { walk: floor, position: toldPosition !== null };
  };

  const adjust = (o: WatchOption): WatchOption => {
    const { walk, position } = walkFor(o);
    if (position) fromPosition.set(firstTrip(o), walk);
    if (walk === o.from.walkMin) return o;
    const a: WatchOption = { ...o, from: { ...o.from, walkMin: walk } };
    originals.set(a, o);
    return a;
  };

  const primary = adjust(watch.primary);
  const backup = watch.backup && adjust(watch.backup);
  // Only a walk from a position is ever changed, so none means the watch as passed in.
  const untouched = fromPosition.size === 0;
  return {
    watch: untouched ? watch : { ...watch, primary, backup },
    adjust,
    originals,
    fromPosition,
    untouched,
  };
}

/**
 * The watch the monitor plans with now: each option's walk from the position where one
 * applies (see the rules at the top). For GET /v1/today, so it shows what the next tick does.
 */
export function effectiveWatch<W extends Options>(
  state: MonitorState,
  watch: W,
  ctx: PositionContext,
  now: Temporal.Instant,
  live: LiveIndex,
): W {
  return adjustWatch(state, watch, ctx, usablePosition(ctx, watch, now, live)).watch;
}

/**
 * One monitoring tick (as `step`) with the student's position. Returns the watch with the
 * stored walks (so a position never rewrites the plan), and the told walk recorded in state.
 */
export function stepWithPosition(
  state: MonitorState,
  watch: Watch,
  input: StepInput,
  ctx: PositionContext,
): StepResult {
  const { now, live } = input;
  const p = usablePosition(ctx, watch, now, live);
  const a = adjustWatch(state, watch, ctx, p);
  if (a.untouched && p === null) return step(state, watch, input);

  const finder = input.findAlternative;
  const adjustedInput: StepInput =
    finder === undefined
      ? input
      : {
          ...input,
          findAlternative: (after, exclude) => {
            const o = finder(after, exclude);
            return o === null ? null : a.adjust(o);
          },
        };

  let r: StepResult;
  const bus = firstTrip(watch.primary);
  if (p !== null && POSITION_PHASES.includes(state.phase) && cannotMakeIt(p, watch, ctx, live)) {
    // `confirming` names the bus and the fix (step's own triggers name the bus alone, so the
    // two never confirm each other).
    const key = `${POSITION_CONFIRM_PREFIX}${bus}@`;
    const confirmed =
      state.confirming?.startsWith(key) === true &&
      state.confirming !== `${key}${p.recordedAt.toString()}`;
    r = confirmed
      ? switchBus(state, a.watch, adjustedInput, 'too_late')
      : {
          state: { ...state, confirming: `${key}${p.recordedAt.toString()}` },
          watch: a.watch,
          message: null,
        };
  } else {
    r = step(state, a.watch, adjustedInput);
  }

  const restore = (o: WatchOption) => a.originals.get(o) ?? o;
  const outWatch: Watch =
    r.watch === a.watch
      ? watch
      : {
          ...r.watch,
          primary: restore(r.watch.primary),
          backup: r.watch.backup && restore(r.watch.backup),
        };
  const told = r.state.told;
  const outState: MonitorState =
    told === null || told === state.told
      ? r.state
      : {
          ...r.state,
          told: { ...told, positionWalkMin: a.fromPosition.get(told.tripId) ?? null },
        };
  return { ...r, state: outState, watch: outWatch };
}

/**
 * True when, walking from `p`, the student reaches the boarding stop after the primary bus
 * leaves: leave_at by that walk more than LEAVE_MARGIN_SECS before the fix was taken. A broken
 * bus is left to the monitor's own triggers.
 */
function cannotMakeIt(
  p: TripPosition,
  watch: Watch,
  ctx: PositionContext,
  live: LiveIndex,
): boolean {
  const walk = walkFrom(p, watch.primary, ctx);
  if (walk === null) return false;
  const f = forecast({ ...watch.primary, from: { ...watch.primary.from, walkMin: walk } }, live);
  return f.broken === null && secs(p.recordedAt, f.leaveAt) > LEAVE_MARGIN_SECS;
}
