import { distanceM, walkMinutes, type LatLon } from '@busward/gtfs/geo';
import type { Stop } from '../api/stop-search';
import { clampToBounds, walkMinutes as walkBounds } from '../components/stepper';
import type { LocationPermission } from '../location/consent';

// "Stops near me" (CLAUDE.md §2.3 step 2): computed on the phone from the cached stop list. The
// position is used for this one calculation and never sent, logged or stored (§9 principle 3).

/** How many stops the list shows, and how far away they may be (straight line). */
export const NEAR_LIMIT = 8;
export const NEAR_MAX_M = 1000;

export interface NearStop {
  stop: Stop;
  /** Straight-line metres from the phone. */
  distanceM: number;
  /** §4.5 estimate: straight line × 1.3 ÷ 80 m/min, rounded up. */
  walkMin: number;
}

/**
 * The closest stops within `maxM`, nearest first. Ties (same distance, e.g. two stops on one
 * pole) sort by name, then stop_id, so the order never changes between renders. Each stop_id is
 * its own row: the two directions of one corner stay separate (§4.2, never merge).
 */
export function nearestStops(
  stops: readonly Stop[],
  here: LatLon,
  limit = NEAR_LIMIT,
  maxM = NEAR_MAX_M,
): NearStop[] {
  const near: NearStop[] = [];
  for (const stop of stops) {
    const d = distanceM(here, stop);
    if (d <= maxM) near.push({ stop, distanceM: d, walkMin: walkMinutes(d) });
  }
  near.sort(
    (a, b) =>
      a.distanceM - b.distanceM ||
      a.stop.name.localeCompare(b.stop.name) ||
      (a.stop.stop_id < b.stop.stop_id ? -1 : a.stop.stop_id > b.stop.stop_id ? 1 : 0),
  );
  return near.slice(0, Math.max(0, limit));
}

/** The walk the stepper starts at after picking a nearby stop; the student can still change it. */
export function prefillWalk(walkMin: number): number {
  return clampToBounds(walkMin, walkBounds);
}

/** What tapping "Stops near me" does, given the phone's location permission. */
export type NearMeStep = 'locate' | 'ask' | 'blocked';

export function nearMeStep(permission: LocationPermission): NearMeStep {
  if (permission === 'granted') return 'locate';
  // Refused and the phone will not ask again: only its settings can change that. Say so once,
  // quietly; never send the student to Settings by ourselves (never nag).
  if (permission === 'blocked') return 'blocked';
  return 'ask';
}

export type NearMeResult =
  | { kind: 'found'; here: LatLon }
  /** Refused at the prompt just now, or earlier and the phone will not ask again. */
  | { kind: 'denied' }
  /** Allowed, but the phone gave no position (location services off, indoors, timed out). */
  | { kind: 'unavailable' };

export interface NearMeDeps {
  getPermission(): Promise<LocationPermission>;
  /** The system prompt. Called only from the student's tap on "Stops near me" (§8). */
  requestPermission(): Promise<LocationPermission>;
  /** One current position. May reject (services off) or never settle. */
  currentPosition(): Promise<LatLon>;
  /** The phone's last fix if recent enough, else null. */
  lastKnownPosition(): Promise<LatLon | null>;
  /** Resolves when the current-position read has taken too long. */
  timeout(): Promise<void>;
}

/**
 * One position for "Stops near me": ask for permission if the phone can still ask, then a single
 * current read raced against a timeout, falling back to the last known position. Never watches.
 */
export async function locateForNearMe(deps: NearMeDeps): Promise<NearMeResult> {
  let permission = await deps.getPermission();
  const step = nearMeStep(permission);
  if (step === 'blocked') return { kind: 'denied' };
  if (step === 'ask') {
    permission = await deps.requestPermission();
    if (permission !== 'granted') return { kind: 'denied' };
  }

  const current = await Promise.race([
    deps.currentPosition().then(
      (here) => here,
      () => null,
    ),
    deps.timeout().then(() => null),
  ]);
  if (current !== null) return { kind: 'found', here: current };

  const last = await deps.lastKnownPosition().catch(() => null);
  return last === null ? { kind: 'unavailable' } : { kind: 'found', here: last };
}
