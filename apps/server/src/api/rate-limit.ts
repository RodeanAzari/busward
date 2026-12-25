// Fixed-window rate limits kept in memory (CLAUDE.md §10.3). The server is one process
// (§7.1), so one in-memory table is enough; revisit if the API is ever scaled out.

import type { Clock } from '@busward/shared';

export interface Limit {
  max: number;
  windowMs: number;
}

/**
 * Defaults, chosen without traffic data (DECISIONS.md 2026-11-25 M3). The per-IP limits are
 * loose because many students share one campus Wi-Fi address.
 */
export const LIMITS = {
  /** Every request, per client IP. */
  ip: { max: 600, windowMs: 60_000 },
  /**
   * GET/HEAD /v1/map/* (public tiles and fonts), per client IP, instead of `ip`. A map session
   * is 50–150 range requests and many students share one campus Wi-Fi address, so this allows
   * about 20–60 sessions a minute from one address (DECISIONS 2026-12-08). The files are static
   * and cached by the phone for a day.
   */
  map: { max: 3_000, windowMs: 60_000 },
  /** Every authenticated request, per device. */
  device: { max: 120, windowMs: 60_000 },
  /** POST /v1/devices, per client IP. */
  createDevice: { max: 20, windowMs: 10 * 60_000 },
  /** POST /v1/feedback, per device. */
  feedback: { max: 20, windowMs: 60 * 60_000 },
  /**
   * POST /v1/plans/:id/position, per device: one every 10 s on average (founder decision
   * 2026-12-07). The monitor reads positions every 30 s, so more would be no use.
   */
  position: { max: 6, windowMs: 60_000 },
  /**
   * POST /v1/schedule-items/:id/next-trip, per device, as for positions (founder decision
   * 2026-12-08). The app asks at most once a minute while Today is open, plus button taps.
   */
  nextTrip: { max: 6, windowMs: 60_000 },
  /**
   * POST /v1/trips/vehicle, per device: the Map tab polls it every 30 s for up to two buses (the
   * next bus home and the bus to the next class; founder decision 2026-12-09), so 4 a minute,
   * with room for retries and reopening the tab.
   */
  tripVehicle: { max: 12, windowMs: 60_000 },
} as const satisfies Record<string, Limit>;

export type LimitName = keyof typeof LIMITS;

/** Expired windows are swept after this many calls, so memory stays bounded. */
const SWEEP_EVERY = 1_000;

export interface RateLimiter {
  /** Count one hit; returns null if allowed, else the seconds until the window resets. */
  hit(name: LimitName, key: string): number | null;
  /** Number of live windows (for tests). */
  size(): number;
}

export function createRateLimiter(clock: Clock, limits: Record<LimitName, Limit> = LIMITS) {
  const windows = new Map<string, { count: number; resetAt: number }>();
  let calls = 0;

  function sweep(now: number): void {
    for (const [k, w] of windows) if (w.resetAt <= now) windows.delete(k);
  }

  const limiter: RateLimiter = {
    hit(name, key) {
      const now = clock().epochMilliseconds;
      if (++calls % SWEEP_EVERY === 0) sweep(now);
      const limit = limits[name];
      const id = `${name}|${key}`;
      let w = windows.get(id);
      if (w === undefined || w.resetAt <= now) {
        w = { count: 0, resetAt: now + limit.windowMs };
        windows.set(id, w);
      }
      w.count += 1;
      return w.count <= limit.max ? null : Math.ceil((w.resetAt - now) / 1000);
    },
    size: () => windows.size,
  };
  return limiter;
}
