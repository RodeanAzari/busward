// Campus stops for the planner and monitor (CLAUDE.md §4.5): each building's candidate stops,
// computed once per static feed version from that version's stops (DECISIONS 2026-12-04).

import { loadBuildings, type Building } from '@bustle/campus';
import {
  buildingLookup,
  buildingStops,
  campusStopLookup,
  loadStopOverrides,
  type StopOverride,
} from '@bustle/campus/building-stops';
import { loadStandInStops, type CampusStop } from '@bustle/campus/stand-in';
import type { LatLon } from '@bustle/gtfs/geo';
import type { FeedIndex } from '@bustle/gtfs/timetable';

export type StopsForBuilding = (buildingCode: string) => readonly CampusStop[];

export interface CampusStops {
  /** The lookup for one feed version (cached while that version's index is alive). */
  forIndex(index: FeedIndex): StopsForBuilding;
  /** The building's position for the walk-instead hint (§5.2 step 6); undefined if unknown. */
  positionOf(buildingCode: string): LatLon | undefined;
}

export interface CampusSource {
  buildings: readonly Building[];
  overrides: readonly StopOverride[];
  /** For a building code not in the buildings file. */
  fallback: readonly CampusStop[];
}

/** Told once per feed version about data that needs a person: lost overrides, empty buildings. */
export type CampusStopsReport = (r: {
  unmatchedOverrides: StopOverride[];
  buildingsWithoutStops: string[];
}) => void;

export function loadCampusSource(): CampusSource {
  return {
    buildings: loadBuildings(),
    overrides: loadStopOverrides().overrides,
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
    forIndex(index) {
      let lookup = cache.get(index);
      if (lookup === undefined) {
        const { byCode, unmatched } = buildingStops(
          source.buildings,
          [...index.stops.values()],
          source.overrides,
        );
        report?.({
          unmatchedOverrides: unmatched,
          buildingsWithoutStops: [...byCode].filter(([, s]) => s.length === 0).map(([c]) => c),
        });
        lookup = campusStopLookup(source.buildings, byCode, source.fallback);
        cache.set(index, lookup);
      }
      return lookup;
    },
  };
}
