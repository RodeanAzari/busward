import { distanceM } from '@busward/gtfs/geo';

// When a new position is worth sending (founder decision 2026-12-07): at most once per 15 s,
// and only after moving at least 25 m or after 60 s, so a student standing still at home sends
// one point a minute and a walking one about every 15–20 s.

export const MIN_INTERVAL_MS = 15_000;
export const MIN_MOVE_M = 25;
export const MAX_QUIET_MS = 60_000;

/** A position from the phone. Kept in memory only, never logged or stored. */
export interface Fix {
  readonly lat: number;
  readonly lon: number;
  readonly accuracyM: number;
  /** When the phone took it (ms since the epoch). */
  readonly at: number;
}

/**
 * Whether to send `next`, given the last point the server accepted for this plan (`sent`, null
 * if none) and when anything was last tried (`triedAt`, null if never; a failed try counts, so
 * a failing server is not asked more often than once per 15 s).
 */
export function worthSending(
  next: Fix,
  sent: Fix | null,
  triedAt: number | null,
  now: number,
): boolean {
  if (triedAt !== null && now - triedAt < MIN_INTERVAL_MS) return false;
  if (sent === null) return true;
  return distanceM(sent, next) >= MIN_MOVE_M || next.at - sent.at >= MAX_QUIET_MS;
}
