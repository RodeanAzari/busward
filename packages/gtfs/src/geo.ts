// Straight-line distance and walking estimates (CLAUDE.md §4.5, §5.2).

export interface LatLon {
  lat: number;
  lon: number;
}

const EARTH_RADIUS_M = 6_371_008.8;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle (haversine) distance in metres. */
export function distanceM(a: LatLon, b: LatLon): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Streets are not straight lines: §4.5 walks 1.3 × the straight line. */
export const WALK_DETOUR_FACTOR = 1.3;
export const WALK_SPEED_M_PER_MIN = 80;

/** Walking minutes for a straight-line distance, rounded up (§4.5). */
export function walkMinutes(straightLineM: number): number {
  // Round to 1e-9 first so 10.000000000002 is not pushed up to 11 by float noise.
  const exact = (straightLineM * WALK_DETOUR_FACTOR) / WALK_SPEED_M_PER_MIN;
  return Math.ceil(Math.round(exact * 1e9) / 1e9);
}
