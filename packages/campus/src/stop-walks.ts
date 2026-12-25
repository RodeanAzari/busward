// Walking times from each building to its nearby stops along real streets and paths, computed
// offline by Valhalla on OpenStreetMap data (`pnpm campus:walks`, DECISIONS 2026-12-07) and
// committed as data/campus/building-stop-walks.json. building-stops.ts uses them in place of the
// straight-line estimate; hand overrides still win. A walk is used only while the building and
// the stop are where they were when it was computed, so moving a building in buildings.json
// (H5) or a stop in a new feed falls back to the estimate until the file is regenerated.

import { readFileSync } from 'node:fs';
import type { LatLon } from '@busward/gtfs/geo';
import { z } from 'zod';

const Position = { lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) };

const WalksFile = z.strictObject({
  note: z.string(),
  campus_id: z.string().min(1),
  attribution: z.string().min(1),
  licence: z.literal('ODbL-1.0'),
  generated_on: z.iso.date(),
  source: z.record(z.string(), z.unknown()),
  buildings: z.array(
    z.strictObject({
      code: z.string().min(1),
      ...Position,
      walks: z.array(
        z.strictObject({
          stop_id: z.string().min(1),
          stop_lat: Position.lat,
          stop_lon: Position.lon,
          distance_m: z.number().int().nonnegative(),
          time_s: z.number().int().nonnegative(),
          walk_minutes: z.number().int().min(0).max(30),
        }),
      ),
    }),
  ),
});

/** One generated walk, with the positions it was computed between. */
export interface StopWalk {
  buildingCode: string;
  stopId: string;
  walkMinutes: number;
  buildingAt: LatLon;
  stopAt: LatLon;
}

export interface StopWalks {
  campusId: string;
  walks: StopWalk[];
}

/**
 * Parse the walks file's contents. Throws on a bad shape, a building or pair listed twice, or
 * walk minutes that are not the walking time rounded up to the minute.
 */
export function parseStopWalks(json: unknown): StopWalks {
  const data = WalksFile.parse(json);
  const seen = new Set<string>();
  const walks: StopWalk[] = [];
  for (const b of data.buildings) {
    if (seen.has(b.code)) throw new Error(`stop walks: building ${b.code} is listed twice`);
    seen.add(b.code);
    const stops = new Set<string>();
    for (const w of b.walks) {
      const key = `${b.code}|${w.stop_id}`;
      if (stops.has(w.stop_id)) throw new Error(`stop walks: ${key} is listed twice`);
      stops.add(w.stop_id);
      if (w.walk_minutes !== Math.ceil(w.time_s / 60)) {
        throw new Error(`stop walks: ${key} walk_minutes is not time_s / 60 rounded up`);
      }
      walks.push({
        buildingCode: b.code,
        stopId: w.stop_id,
        walkMinutes: w.walk_minutes,
        buildingAt: { lat: b.lat, lon: b.lon },
        stopAt: { lat: w.stop_lat, lon: w.stop_lon },
      });
    }
  }
  return { campusId: data.campus_id, walks };
}

export function loadStopWalks(
  url = new URL('../../../data/campus/building-stop-walks.json', import.meta.url),
): StopWalks {
  return parseStopWalks(JSON.parse(readFileSync(url, 'utf8')));
}
