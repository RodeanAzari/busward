import type { Place } from '@busward/shared';
import { walkMinutes } from '../components/stepper';

// Editing the home stop list (CLAUDE.md §5.1: up to 3 home stops). PUT /v1/places replaces
// the whole list, so each edit builds the full new list. Each returns null when the edit is
// not allowed, so the screen sends nothing.

/** Matches the server's `Places` schema (max 3); a test keeps them in step. */
export const MAX_HOME_STOPS = 3;

export function canAddStop(places: readonly Place[]): boolean {
  return places.length < MAX_HOME_STOPS;
}

/**
 * Add a stop at the default walk time, or at `walk` ("Stops near me" estimate). Not when full or
 * already a home stop.
 */
export function withStopAdded(
  places: readonly Place[],
  stopId: string,
  walk: number = walkMinutes.initial,
): Place[] | null {
  if (!canAddStop(places) || places.some((p) => p.stop_id === stopId)) return null;
  return [...places, { stop_id: stopId, walk_minutes: walk, label: null }];
}

/**
 * Remove a stop. The last one stays: with no home stop there is nothing to plan from, and the
 * app would send the student back to setup.
 */
export function withStopRemoved(places: readonly Place[], stopId: string): Place[] | null {
  if (places.length <= 1 || !places.some((p) => p.stop_id === stopId)) return null;
  return places.filter((p) => p.stop_id !== stopId);
}

/** Change one stop's walk time; null when it is unchanged, out of range or not a home stop. */
export function withWalk(places: readonly Place[], stopId: string, walk: number): Place[] | null {
  const current = places.find((p) => p.stop_id === stopId);
  if (current === undefined || current.walk_minutes === walk) return null;
  if (!Number.isInteger(walk) || walk < walkMinutes.min || walk > walkMinutes.max) return null;
  return places.map((p) => (p.stop_id === stopId ? { ...p, walk_minutes: walk } : p));
}
