import { describe, expect, it } from 'vitest';
import { createRateLimiter, LIMITS, type Limit, type LimitName } from './rate-limit.ts';

function setup(max = 3, windowMs = 60_000) {
  let ms = Date.UTC(2026, 10, 25, 14);
  const limit: Limit = { max, windowMs };
  const limits: Record<LimitName, Limit> = {
    ip: limit,
    map: limit,
    device: limit,
    createDevice: limit,
    feedback: limit,
    position: limit,
    nextTrip: limit,
    tripVehicle: limit,
  };
  const limiter = createRateLimiter(() => Temporal.Instant.fromEpochMilliseconds(ms), limits);
  return {
    limiter,
    advance: (by: number) => {
      ms += by;
    },
  };
}

describe('createRateLimiter', () => {
  it('allows exactly max hits per window, then reports seconds until the window resets', () => {
    const { limiter, advance } = setup(3, 60_000);
    expect([1, 2, 3].map(() => limiter.hit('ip', 'a'))).toEqual([null, null, null]);
    advance(15_500);
    expect(limiter.hit('ip', 'a')).toBe(45);
  });

  it('opens a new window once the old one ends, not before', () => {
    const { limiter, advance } = setup(1, 60_000);
    expect(limiter.hit('ip', 'a')).toBeNull();
    advance(59_999);
    expect(limiter.hit('ip', 'a')).toBe(1);
    advance(1);
    expect(limiter.hit('ip', 'a')).toBeNull();
  });

  it('counts keys and limit names separately', () => {
    const { limiter } = setup(1);
    expect(limiter.hit('ip', 'a')).toBeNull();
    expect(limiter.hit('ip', 'b')).toBeNull();
    expect(limiter.hit('device', 'a')).toBeNull();
    expect(limiter.hit('ip', 'a')).not.toBeNull();
  });

  it('forgets expired windows, so memory does not grow with every key ever seen', () => {
    const { limiter, advance } = setup(5, 1_000);
    for (let i = 0; i < 5_000; i++) {
      limiter.hit('ip', `client-${String(i)}`);
      advance(10);
    }
    // At 10 ms per hit and 1 s windows, only ~100 windows are live; sweeps run every 1,000 hits.
    expect(limiter.size()).toBeLessThanOrEqual(1_100);
  });

  it('defaults are strict where §10.3 asks: device creation, feedback and positions', () => {
    expect(LIMITS.createDevice.max / LIMITS.createDevice.windowMs).toBeLessThan(
      LIMITS.ip.max / LIMITS.ip.windowMs,
    );
    expect(LIMITS.feedback.max / LIMITS.feedback.windowMs).toBeLessThan(
      LIMITS.device.max / LIMITS.device.windowMs,
    );
    // A map session is up to ~150 requests; one campus address must fit many students at once
    // without the map using up the general per-IP budget (DECISIONS 2026-12-08).
    expect(LIMITS.map.max / LIMITS.map.windowMs).toBeGreaterThanOrEqual(
      (20 * 150) / LIMITS.ip.windowMs,
    );
    // Founder decision 2026-12-07: at most one position every 10 s on average.
    expect(LIMITS.position.windowMs / LIMITS.position.max).toBeGreaterThanOrEqual(10_000);
  });
});
