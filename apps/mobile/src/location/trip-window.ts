import type { TodayResponse } from '@busward/shared';

// Which of today's commutes is in its trip window now (CLAUDE.md §2.4 Ride mode, §15 "Trip
// window"; founder decision 2026-12-07): from 20 minutes before the leave time until arrival,
// outbound commutes only. The server decides for real (409 outside_trip_window); this only
// keeps the phone from watching its position, or sending, when the server would refuse.

export const WINDOW_BEFORE_LEAVE_MS = 20 * 60_000;

/** Plans the monitor will not act on again: nothing to re-plan, so nothing to send. */
const CLOSED_STATES = new Set(['SKIPPED', 'NO_ROUTE', 'DONE', 'EXPIRED']);
const CLOSED_PHASES = new Set(['DONE', 'EXPIRED']);

export interface TripWindow {
  readonly planId: string;
  readonly startsAt: number;
  readonly endsAt: number;
}

type Commute = TodayResponse['commutes'][number];

/**
 * The window of one commute, or null when it has none. The plan's leave time and the monitor's
 * forecast can differ (a late or early bus); the window here is the part both agree on (the
 * later start, the earlier end), so the phone never sends where the server, whichever time it
 * uses, would answer 409 and end sending for the trip.
 */
export function tripWindowOf(c: Commute): TripWindow | null {
  if (c.kind !== 'outbound' || CLOSED_STATES.has(c.state)) return null;
  const m = c.monitor ?? null;
  if (m !== null && CLOSED_PHASES.has(m.phase)) return null;
  const leaves = [c.leave_at, m?.forecast.primary.leave_at].filter(isTime);
  const arrivals = [c.primary?.door_arrival_at, m?.forecast.primary.door_arrival_at].filter(isTime);
  if (leaves.length === 0 || arrivals.length === 0) return null;
  const startsAt = Math.max(...leaves.map(Date.parse)) - WINDOW_BEFORE_LEAVE_MS;
  const endsAt = Math.min(...arrivals.map(Date.parse));
  if (!(startsAt < endsAt)) return null;
  return { planId: c.id, startsAt, endsAt };
}

/** The commute whose window holds `now` (the earliest-ending if two overlap), else null. */
export function activeTripWindow(today: TodayResponse | undefined, now: number): TripWindow | null {
  if (today === undefined) return null;
  let found: TripWindow | null = null;
  for (const c of today.commutes) {
    const w = tripWindowOf(c);
    if (w === null || now < w.startsAt || now >= w.endsAt) continue;
    if (found === null || w.endsAt < found.endsAt) found = w;
  }
  return found;
}

function isTime(t: string | null | undefined): t is string {
  return typeof t === 'string' && !Number.isNaN(Date.parse(t));
}
