// building_stops (CLAUDE.md §4.5): for each building, the bus stops within 600 m with walking
// minutes along real paths where data/campus/building-stop-walks.json has them (stop-walks.ts),
// else from the straight line (× 1.3 ÷ 80 m/min, rounded up), computed from the static feed in
// force, plus hand corrections from data/campus/building-stop-overrides.json where someone has
// walked it and the minutes are wrong. Stop IDs are never merged (§4.2): each direction of
// travel is its own candidate, and the trip search picks whichever the bus actually serves.

import { readFileSync } from 'node:fs';
import { distanceM, walkMinutes, type LatLon } from '@busward/gtfs/geo';
import { z } from 'zod';
import type { Building } from './buildings.ts';
import type { CampusStop } from './stand-in.ts';
import type { StopWalk } from './stop-walks.ts';

export const BUILDING_STOP_RADIUS_M = 600;

/** A generated walk counts only while both ends are within this of where it was computed. */
export const WALK_POSITION_TOLERANCE_M = 10;

/** The fields of a GTFS stop this needs (structurally a `Stop` from @busward/gtfs/static). */
export interface FeedStop extends LatLon {
  stopId: string;
  locationType: number;
}

interface Ranked extends CampusStop {
  distanceM: number;
}

const byWalkThenDistance = (a: Ranked, b: Ranked) =>
  a.walkMin - b.walkMin ||
  a.distanceM - b.distanceM ||
  (a.stopId < b.stopId ? -1 : a.stopId > b.stopId ? 1 : 0);

function ranked(
  at: LatLon,
  stops: Iterable<FeedStop>,
  radiusM: number,
  walkOf: (s: FeedStop, straightLineM: number) => number = (_, d) => walkMinutes(d),
): Ranked[] {
  const out: Ranked[] = [];
  for (const s of stops) {
    // Boarding points only: stations and entrances (location_type ≠ 0) have no buses.
    if (s.locationType !== 0) continue;
    const d = distanceM(at, s);
    if (d <= radiusM) out.push({ stopId: s.stopId, walkMin: walkOf(s, d), distanceM: d });
  }
  return out.sort(byWalkThenDistance);
}

/** Boarding stops within `radiusM` of `at`, nearest first, with §4.5 walking minutes. */
export function stopsNear(
  at: LatLon,
  stops: Iterable<FeedStop>,
  radiusM = BUILDING_STOP_RADIUS_M,
): CampusStop[] {
  return ranked(at, stops, radiusM).map(({ stopId, walkMin }) => ({ stopId, walkMin }));
}

/** A hand correction: `walkMinutes` null means never use this stop for this building. */
export interface StopOverride {
  buildingCode: string;
  stopId: string;
  walkMinutes: number | null;
}

export interface BuildingStops {
  /** Candidate stops per building code, best first. Empty when no stop is in range. */
  byCode: Map<string, CampusStop[]>;
  /** Overrides naming a building or stop that the data does not have (skipped; log them). */
  unmatched: StopOverride[];
  /** Generated walks not used because the building or stop has moved (regenerate the file). */
  staleWalks: StopWalk[];
}

/**
 * Candidate stops for every building from one feed's stops: generated walking minutes where
 * the walks file has the pair, the straight-line estimate otherwise, then the overrides.
 */
export function buildingStops(
  buildings: readonly Building[],
  stops: readonly FeedStop[],
  overrides: readonly StopOverride[],
  walks: readonly StopWalk[] = [],
): BuildingStops {
  const feed = new Map(stops.map((s) => [s.stopId, s]));
  const byCode = new Map<string, CampusStop[]>();
  const unmatched: StopOverride[] = [];
  const staleWalks: StopWalk[] = [];
  const known = new Set(buildings.map((b) => b.code));
  for (const o of overrides) {
    if (!known.has(o.buildingCode) || !feed.has(o.stopId)) unmatched.push(o);
  }
  const walkByPair = new Map(walks.map((w) => [`${w.buildingCode}|${w.stopId}`, w]));
  for (const b of buildings) {
    const walkOf = (s: FeedStop, d: number) => {
      const w = walkByPair.get(`${b.code}|${s.stopId}`);
      if (w === undefined) return walkMinutes(d);
      const moved =
        distanceM(w.buildingAt, b) > WALK_POSITION_TOLERANCE_M ||
        distanceM(w.stopAt, s) > WALK_POSITION_TOLERANCE_M;
      if (!moved) return w.walkMinutes;
      staleWalks.push(w);
      return walkMinutes(d);
    };
    const list = new Map(
      ranked(b, stops, BUILDING_STOP_RADIUS_M, walkOf).map((r) => [r.stopId, r]),
    );
    for (const o of overrides) {
      const s = o.buildingCode === b.code ? feed.get(o.stopId) : undefined;
      if (s === undefined) continue;
      if (o.walkMinutes === null) list.delete(o.stopId);
      else
        list.set(o.stopId, {
          stopId: o.stopId,
          walkMin: o.walkMinutes,
          distanceM: distanceM(b, s),
        });
    }
    byCode.set(
      b.code,
      [...list.values()]
        .sort(byWalkThenDistance)
        .map(({ stopId, walkMin }) => ({ stopId, walkMin })),
    );
  }
  return { byCode, unmatched, staleWalks };
}

/**
 * The campus stops for a schedule item's building code. A code or alias in the buildings file
 * (any case) gets that building's stops, which are empty (so NO_ROUTE) if none is in range: the
 * stand-in stops sit on the main campus and could be far from the building. A code not in the
 * file gets the stand-in campus stops, as every code did before (DECISIONS 2026-12-04).
 */
export function campusStopLookup(
  buildings: readonly Building[],
  byCode: ReadonlyMap<string, readonly CampusStop[]>,
  fallback: readonly CampusStop[],
): (code: string) => readonly CampusStop[] {
  const find = buildingLookup(buildings);
  return (code) => {
    const known = find(code);
    return known === undefined ? fallback : (byCode.get(known.code) ?? []);
  };
}

/** The building a schedule item's code names (its code or an alias, any case), if any. */
export function buildingLookup(
  buildings: readonly Building[],
): (code: string) => Building | undefined {
  const byKey = new Map<string, Building>();
  for (const b of buildings) {
    for (const key of [b.code, ...b.aliases]) byKey.set(key.toUpperCase(), b);
  }
  return (code) => byKey.get(code.trim().toUpperCase());
}

const OverridesFile = z.strictObject({
  note: z.string(),
  campus_id: z.string().min(1),
  overrides: z.array(
    z.strictObject({
      building_code: z.string().min(1),
      stop_id: z.string().min(1),
      walk_minutes: z.number().int().min(0).max(30).nullable(),
      reason: z.string().min(1),
      checked_by: z.string().min(1),
      checked_on: z.iso.date(),
    }),
  ),
});

export interface StopOverrides {
  campusId: string;
  overrides: StopOverride[];
}

/** Parse the overrides file's contents. Throws on a bad shape or a pair corrected twice. */
export function parseStopOverrides(json: unknown): StopOverrides {
  const data = OverridesFile.parse(json);
  const seen = new Set<string>();
  for (const o of data.overrides) {
    const key = `${o.building_code}|${o.stop_id}`;
    if (seen.has(key)) throw new Error(`stop overrides: ${key} is corrected twice`);
    seen.add(key);
  }
  return {
    campusId: data.campus_id,
    overrides: data.overrides.map((o) => ({
      buildingCode: o.building_code,
      stopId: o.stop_id,
      walkMinutes: o.walk_minutes,
    })),
  };
}

export function loadStopOverrides(
  url = new URL('../../../data/campus/building-stop-overrides.json', import.meta.url),
): StopOverrides {
  return parseStopOverrides(JSON.parse(readFileSync(url, 'utf8')));
}
