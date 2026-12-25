// Campus stops for the planner and monitor (CLAUDE.md §4.5): each building's candidate stops,
// computed once per static feed version from that version's stops (DECISIONS 2026-12-04).

import { loadBuildings, type Building } from '@busward/campus';
import {
  buildingLookup,
  buildingStops,
  campusStopLookup,
  loadStopOverrides,
  type StopOverride,
} from '@busward/campus/building-stops';
import { loadStandInStops, type CampusStop } from '@busward/campus/stand-in';
import { loadStopWalks, type StopWalk } from '@busward/campus/stop-walks';
import type { LatLon } from '@busward/gtfs/geo';
import type { FeedIndex } from '@busward/gtfs/timetable';

export type StopsForBuilding = (buildingCode: string) => readonly CampusStop[];

export interface CampusStops {
  /** The lookup for one feed version (cached while that version's index is alive). */
  forIndex(index: FeedIndex): StopsForBuilding;
  /** The building's position for the walk-instead hint (§5.2 step 6); undefined if unknown. */
  positionOf(buildingCode: string): LatLon | undefined;
  /** Whether a founder has checked the building's row; false for a code not in the file. */
  isVerified(buildingCode: string): boolean;
}

export interface CampusSource {
  buildings: readonly Building[];
  overrides: readonly StopOverride[];
  /** Walking minutes along real paths (building-stop-walks.json); [] means estimates only. */
  walks: readonly StopWalk[];
  /** For a building code not in the buildings file. */
  fallback: readonly CampusStop[];
}

/**
 * Told once per feed version about data that needs a person: lost overrides, empty buildings,
 * and generated walks whose building or stop has moved (as "CODE|stop_id").
 */
export type CampusStopsReport = (r: {
  unmatchedOverrides: StopOverride[];
  buildingsWithoutStops: string[];
  staleWalks: string[];
}) => void;

export function loadCampusSource(): CampusSource {
  return {
    buildings: loadBuildings(),
    overrides: loadStopOverrides().overrides,
    walks: loadStopWalks().walks,
    fallback: loadStandInStops(),
  };
}

export function createCampusStops(
  source: CampusSource = loadCampusSource(),
  report?: CampusStopsReport,
): CampusStops {
  const cache = new WeakMap<FeedIndex, StopsForBuilding>();
  const findBuilding = buildingLookup(source.buildings);
  return {
    positionOf(code) {
      const b = findBuilding(code);
      return b === undefined ? undefined : { lat: b.lat, lon: b.lon };
    },
    isVerified(code) {
      return findBuilding(code)?.verified ?? false;
    },
    forIndex(index) {
      let lookup = cache.get(index);
      if (lookup === undefined) {
        const { byCode, unmatched, staleWalks } = buildingStops(
          source.buildings,
          [...index.stops.values()],
          source.overrides,
          source.walks,
        );
        report?.({
          unmatchedOverrides: unmatched,
          buildingsWithoutStops: [...byCode].filter(([, s]) => s.length === 0).map(([c]) => c),
          staleWalks: staleWalks.map((w) => `${w.buildingCode}|${w.stopId}`),
        });
        lookup = campusStopLookup(source.buildings, byCode, source.fallback);
        cache.set(index, lookup);
      }
      return lookup;
    },
  };
}
