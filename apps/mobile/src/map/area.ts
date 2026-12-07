// Where the Map tab may look (P2-8). The tiles cover only the LTC service area, cut by
// scripts/map-tiles.sh with the same box; keep the two in step.

export type LngLat = readonly [lon: number, lat: number];
/** [west, south, east, north], as the map library and the pmtiles CLI take it. */
export type Bounds = readonly [west: number, south: number, east: number, north: number];

/** The tile file's box (scripts/map-tiles.sh BBOX). */
export const MAP_BOUNDS: Bounds = [-81.45, 42.85, -81.05, 43.1];
/** The middle of the tiles, used only if no campus building is inside them. */
export const MAP_CENTRE: LngLat = [
  (MAP_BOUNDS[0] + MAP_BOUNDS[2]) / 2,
  (MAP_BOUNDS[1] + MAP_BOUNDS[3]) / 2,
];
/** The tiles stop at zoom 15; MapLibre over-zooms them up to MAX_ZOOM. */
export const MIN_ZOOM = 10;
export const MAX_ZOOM = 18;
/** Campus at this zoom shows the main buildings and the streets around them. */
export const CAMPUS_ZOOM = 15;

export function inBounds([lon, lat]: LngLat, [w, s, e, n]: Bounds = MAP_BOUNDS): boolean {
  return lon >= w && lon <= e && lat >= s && lat <= n;
}

/** The middle of the box around `points` (so a cluster of buildings does not pull it). Null for none. */
export function centreOf(points: readonly LngLat[]): LngLat | null {
  const box = boundsOf(points);
  if (box === null) return null;
  const [w, s, e, n] = box;
  return [(w + e) / 2, (s + n) / 2];
}

/** The smallest box holding every point; null for none. */
export function boundsOf(points: readonly LngLat[]): Bounds | null {
  if (points.length === 0) return null;
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const [lon, lat] of points) {
    w = Math.min(w, lon);
    e = Math.max(e, lon);
    s = Math.min(s, lat);
    n = Math.max(n, lat);
  }
  return [w, s, e, n];
}

/**
 * Where the map opens: campus (the box around the campus buildings) when the student has no
 * stops on the map, otherwise the box around campus and their stops, so both are in view.
 * Points outside the tiles are left out (a bad coordinate must not send the map to the ocean).
 */
export function initialView(
  campus: readonly LngLat[],
  stops: readonly LngLat[],
): { kind: 'centre'; centre: LngLat } | { kind: 'bounds'; bounds: Bounds } {
  const centre = centreOf(campus.filter((p) => inBounds(p))) ?? MAP_CENTRE;
  const shown = stops.filter((p) => inBounds(p));
  if (shown.length === 0) return { kind: 'centre', centre };
  return { kind: 'bounds', bounds: boundsOf([centre, ...shown]) ?? MAP_BOUNDS };
}
