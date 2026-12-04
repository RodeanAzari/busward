// Stand-in campus stops (founder decision 2026-11-26): real stops near the main campus centre.
// Since 2026-12-04 only for a building code not in buildings.json (building-stops.ts).

import { readFileSync } from 'node:fs';
import { z } from 'zod';

const StandIn = z.strictObject({
  note: z.string(),
  campus_id: z.string(),
  verified: z.literal(false),
  stops: z
    .array(
      z.strictObject({
        stop_id: z.string().min(1),
        name: z.string(),
        distance_m: z.number().int().nonnegative(),
        walk_minutes: z.number().int().min(0).max(30),
      }),
    )
    .min(1),
});

export interface CampusStop {
  stopId: string;
  walkMin: number;
}

/** Parse the stand-in file's contents. Throws if it does not match the expected shape. */
export function parseStandInStops(json: unknown): CampusStop[] {
  const data = StandIn.parse(json);
  const ids = new Set(data.stops.map((s) => s.stop_id));
  if (ids.size !== data.stops.length) throw new Error('stand-in stops: duplicate stop_id');
  return data.stops.map((s) => ({ stopId: s.stop_id, walkMin: s.walk_minutes }));
}

export function loadStandInStops(
  url = new URL('../../../data/campus/stand-in-stops.json', import.meta.url),
): CampusStop[] {
  return parseStandInStops(JSON.parse(readFileSync(url, 'utf8')));
}
