import { describe, expect, it } from 'vitest';
import { distanceM } from '@busward/gtfs/geo';
import { worthSending, type Fix } from './throttle';

// Founder decision 2026-12-07: at most one point per 15 s, and only after moving ≥ 25 m or
// after 60 s. Positions near Western's campus.

const T0 = Date.parse('2026-12-07T13:30:00Z');
const fix = (lat: number, lon: number, atMs: number): Fix => ({
  lat,
  lon,
  accuracyM: 10,
  at: atMs,
});
const HOME = { lat: 43.0096, lon: -81.2737 };
/** About 30 m north of HOME (1° latitude ≈ 111.2 km). */
const NORTH_30M = { lat: HOME.lat + 30 / 111_195, lon: HOME.lon };
/** About 20 m north. */
const NORTH_20M = { lat: HOME.lat + 20 / 111_195, lon: HOME.lon };

describe('distanceM', () => {
  it('matches known distances', () => {
    expect(distanceM(HOME, HOME)).toBe(0);
    expect(distanceM(HOME, NORTH_30M)).toBeCloseTo(30, 0);
    // One degree of longitude at 43° N is about 81.4 km.
    expect(distanceM(HOME, { lat: HOME.lat, lon: HOME.lon + 1 }) / 1000).toBeCloseTo(81.4, 0);
    // Symmetric.
    expect(distanceM(NORTH_30M, HOME)).toBeCloseTo(distanceM(HOME, NORTH_30M), 9);
  });
});

describe('worthSending', () => {
  const sent = fix(HOME.lat, HOME.lon, T0);

  it('sends the first point of a plan', () => {
    expect(worthSending(sent, null, null, T0)).toBe(true);
  });

  it('never sends within 15 s of the last try, even after a long move', () => {
    const far = fix(NORTH_30M.lat + 0.01, NORTH_30M.lon, T0 + 14_999);
    expect(worthSending(far, sent, T0, T0 + 14_999)).toBe(false);
    expect(worthSending(far, sent, T0, T0 + 15_000)).toBe(true);
  });

  it('counts a failed try toward the 15 s (no last accepted point)', () => {
    expect(worthSending(sent, null, T0, T0 + 10_000)).toBe(false);
    expect(worthSending(sent, null, T0, T0 + 15_000)).toBe(true);
  });

  it('sends after a move of 25 m or more', () => {
    expect(
      worthSending(fix(NORTH_30M.lat, NORTH_30M.lon, T0 + 20_000), sent, T0, T0 + 20_000),
    ).toBe(true);
  });

  it('holds a smaller move until 60 s have passed since the sent point', () => {
    const small = (ms: number) => fix(NORTH_20M.lat, NORTH_20M.lon, T0 + ms);
    expect(worthSending(small(20_000), sent, T0, T0 + 20_000)).toBe(false);
    expect(worthSending(small(59_999), sent, T0, T0 + 59_999)).toBe(false);
    expect(worthSending(small(60_000), sent, T0, T0 + 60_000)).toBe(true);
  });

  it('sends a still phone once a minute', () => {
    expect(worthSending(fix(HOME.lat, HOME.lon, T0 + 45_000), sent, T0, T0 + 45_000)).toBe(false);
    expect(worthSending(fix(HOME.lat, HOME.lon, T0 + 60_000), sent, T0, T0 + 60_000)).toBe(true);
  });
});
