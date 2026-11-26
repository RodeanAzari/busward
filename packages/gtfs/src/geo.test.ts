import { describe, expect, it } from 'vitest';
import { distanceM, walkMinutes } from './geo.ts';

// Coordinates from the real stops.txt (fixture ltc/2026-11-25). Expected distances were
// computed independently (Python haversine, R = 6 371 008.8 m) before this code was written.
const DUNDADE1 = { lat: 42.98857, lon: -81.2323 };
const DUNDADE2 = { lat: 42.98876, lon: -81.23217 };
const RICHQUEE = { lat: 42.985269, lon: -81.25034 };
const QUEERIC1 = { lat: 42.98525, lon: -81.24965 };
const NATSCI = { lat: 43.010172, lon: -81.273174 };
const ALUMHAL1 = { lat: 43.006041, lon: -81.274944 };

describe('distanceM', () => {
  it('matches an independent haversine on real stop pairs', () => {
    expect(distanceM(DUNDADE1, DUNDADE2)).toBeCloseTo(23.6, 0);
    expect(distanceM(RICHQUEE, QUEERIC1)).toBeCloseTo(56.2, 0);
    expect(distanceM(NATSCI, ALUMHAL1)).toBeCloseTo(481.4, 0);
  });

  it('is zero for the same point and symmetric', () => {
    expect(distanceM(NATSCI, NATSCI)).toBe(0);
    expect(distanceM(NATSCI, ALUMHAL1)).toBe(distanceM(ALUMHAL1, NATSCI));
  });
});

describe('walkMinutes (§4.5: straight line × 1.3 ÷ 80 m/min, rounded up)', () => {
  it('rounds up so a walk is never shorter than estimated', () => {
    expect(walkMinutes(80)).toBe(2); // 104 m → 1.3 min → 2
    expect(walkMinutes(481.4)).toBe(8); // 625.8 m → 7.8 min → 8
  });

  it('is exact on whole minutes and zero for no distance', () => {
    expect(walkMinutes(800 / 1.3)).toBe(10);
    expect(walkMinutes(0)).toBe(0);
  });
});
