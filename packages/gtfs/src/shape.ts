// The street path of one ride, for the Map tab (CLAUDE.md §2.4 F3; DECISIONS 2026-12-08).
// Pure: a GTFS shape and the trip's stops in, the part of the shape between the boarding and
// alighting stops out, or null when the shape does not fit the stops (the app then draws
// straight lines between the stops).
//
// LTC's feed has no shape_dist_traveled, so stops are placed on the shape by geometry: every
// stop of the trip is projected onto the shape, in trip order, never going back along it. The
// order is chosen as a whole (dynamic programming over shape segments, minimising the summed
// stop-to-shape distance), so a shape that passes a stop twice (a loop, an out-and-back) puts
// the stop on the pass that fits the stops before and after it, not on whichever is nearest.

import type { LatLon } from './geo.ts';
import type { Timetable } from './timetable.ts';
import type { LegRef } from './vehicle.ts';

/**
 * A stop further than this from its place on the shape means the shape does not describe the
 * trip (a detour, a wrong shape_id). Measured on the 2026-11-11 LTC zip (every trip, every
 * stop): see DECISIONS 2026-12-08.
 */
export const MAX_STOP_OFF_SHAPE_M = 100;

/** Metres per degree of latitude (mean Earth radius 6 371 008.8 m). */
const M_PER_DEG = (6_371_008.8 * Math.PI) / 180;

interface Placed {
  /** Index of the shape segment (points seg and seg + 1). */
  seg: number;
  /** Fraction along the segment, 0–1. */
  t: number;
  /** Distance from the stop to that place, metres. */
  offM: number;
}

/**
 * The part of `shape` from `stops[fromIndex]` to `stops[toIndex]`, starting and ending at the
 * places on the shape nearest those stops. `stops` are all the trip's stops in stop_sequence
 * order. Null if the shape has fewer than two points, an index is out of range or not in
 * order, any stop from boarding to alighting is more than MAX_STOP_OFF_SHAPE_M from the shape,
 * or the alighting stop does not come after the boarding stop along the shape.
 */
export function cutShape(
  shape: readonly LatLon[],
  stops: readonly LatLon[],
  fromIndex: number,
  toIndex: number,
): LatLon[] | null {
  if (shape.length < 2 || fromIndex < 0 || toIndex >= stops.length || fromIndex >= toIndex) {
    return null;
  }
  const placed = placeStops(shape, stops);
  for (let i = fromIndex; i <= toIndex; i++) {
    if ((placed[i]?.offM ?? Infinity) > MAX_STOP_OFF_SHAPE_M) return null;
  }
  const from = placed[fromIndex];
  const to = placed[toIndex];
  if (from === undefined || to === undefined) return null;
  // Placement never goes back along the shape, so `to` is at or after `from`; at the same
  // place the line below has one point and the cut is null.

  const out: LatLon[] = [];
  const push = (p: LatLon) => {
    const last = out[out.length - 1];
    if (last === undefined || last.lat !== p.lat || last.lon !== p.lon) out.push(p);
  };
  push(along(shape, from));
  for (let k = from.seg + 1; k <= to.seg; k++) {
    const p = shape[k];
    if (p !== undefined) push({ lat: p.lat, lon: p.lon });
  }
  push(along(shape, to));
  return out.length >= 2 ? out : null;
}

/** The point `t` of the way along segment `seg`. */
function along(shape: readonly LatLon[], { seg, t }: Placed): LatLon {
  const a = shape[seg];
  const b = shape[seg + 1];
  if (a === undefined || b === undefined) throw new Error('segment out of range');
  return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
}

/**
 * Each stop's place on the shape, non-decreasing by segment, minimising the summed distance.
 * cost[i][j] = off(i, j) + min over k ≤ j of cost[i-1][k]; O(stops × segments).
 */
function placeStops(shape: readonly LatLon[], stops: readonly LatLon[]): Placed[] {
  const origin = shape[0];
  if (origin === undefined) return [];
  // Metres on a local flat projection: errors are far below a stop's spacing within a city.
  const kx = M_PER_DEG * Math.cos((origin.lat * Math.PI) / 180);
  const xy = (p: LatLon) => [(p.lon - origin.lon) * kx, (p.lat - origin.lat) * M_PER_DEG] as const;
  const pts = shape.map(xy);
  const segs = pts.length - 1;

  /** Where stop `p` falls on segment `j`. */
  const project = (p: readonly [number, number], j: number): Placed => {
    const a = pts[j];
    const b = pts[j + 1];
    if (a === undefined || b === undefined) throw new Error('segment out of range');
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const t =
      len2 === 0 ? 0 : Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
    return { seg: j, t, offM: Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dy * t)) };
  };

  // back[i][j]: for stop i on segment j, the segment of stop i-1 on the cheapest path.
  const back: Int32Array[] = [];
  const stopXy = stops.map(xy);
  let prev: Float64Array | null = null;
  for (const p of stopXy) {
    const cost = new Float64Array(segs);
    const from = new Int32Array(segs);
    let bestPrev = Infinity;
    let bestPrevSeg = 0;
    for (let j = 0; j < segs; j++) {
      if (prev !== null) {
        const c = prev[j] ?? Infinity;
        if (c < bestPrev) {
          bestPrev = c;
          bestPrevSeg = j;
        }
      }
      cost[j] = project(p, j).offM + (prev === null ? 0 : bestPrev);
      from[j] = bestPrevSeg;
    }
    back.push(from);
    prev = cost;
  }
  if (prev === null) return [];

  let seg = 0;
  for (let j = 1; j < segs; j++) if ((prev[j] ?? Infinity) < (prev[seg] ?? Infinity)) seg = j;
  const out: Placed[] = new Array<Placed>(stops.length);
  for (let i = stops.length - 1; i >= 0; i--) {
    const p = stopXy[i];
    if (p === undefined) throw new Error('stop missing');
    out[i] = project(p, seg);
    seg = back[i]?.[seg] ?? 0;
  }
  // Two stops placed on the same segment keep their order along it.
  for (let i = 1; i < out.length; i++) {
    const a = out[i - 1];
    const b = out[i];
    if (a !== undefined && b !== undefined && a.seg === b.seg && b.t < a.t) b.t = a.t;
  }
  return out;
}

/** What cutShape needs for one leg: its trip's shape_id and every stop of the trip. */
export interface LegShapeInput {
  readonly shapeId: string;
  readonly stops: readonly LatLon[];
  readonly fromIndex: number;
  readonly toIndex: number;
}

/**
 * The leg's trip's shape_id and stops from the timetable; null when the timetable does not
 * have the trip on that service date, the trip has no shape_id, or a stop is unknown.
 */
export function legShapeInput(tt: Timetable, leg: LegRef): LegShapeInput | null {
  const visit = (tt.visits.get(leg.fromStopId) ?? []).find(
    (v) => v.trip.trip.tripId === leg.tripId && v.trip.serviceDate.equals(leg.serviceDate),
  );
  const shapeId = visit?.trip.trip.shapeId ?? null;
  if (visit === undefined || shapeId === null) return null;
  const stops: LatLon[] = [];
  let fromIndex = -1;
  let toIndex = -1;
  for (const st of visit.trip.stopTimes) {
    const stop = tt.index.stops.get(st.stopId);
    if (stop === undefined) return null;
    if (st.stopSequence === leg.fromSeq) fromIndex = stops.length;
    if (st.stopSequence === leg.toSeq) toIndex = stops.length;
    stops.push({ lat: stop.lat, lon: stop.lon });
  }
  if (fromIndex < 0 || toIndex < 0) return null;
  return { shapeId, stops, fromIndex, toIndex };
}
