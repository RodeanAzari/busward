// Teaching buildings (CLAUDE.md §4.5) from data/campus/buildings.json. Not wired into the
// planner yet; building_stops is a separate change.

import { readFileSync } from 'node:fs';
import { z } from 'zod';

/** Generous box around the City of London, Ontario. A building outside it is a data error. */
export const LONDON_BOUNDS = { minLat: 42.88, maxLat: 43.08, minLon: -81.4, maxLon: -81.1 };

const BuildingsFile = z.strictObject({
  note: z.string(),
  campus_id: z.string().min(1),
  checked_on: z.iso.date(),
  sources: z.array(z.string().min(1)).min(1),
  buildings: z
    .array(
      z.strictObject({
        code: z.string().regex(/^[A-Z0-9&]{2,6}$/),
        name: z.string().min(1),
        lat: z.number().min(LONDON_BOUNDS.minLat).max(LONDON_BOUNDS.maxLat),
        lon: z.number().min(LONDON_BOUNDS.minLon).max(LONDON_BOUNDS.maxLon),
        aliases: z.array(z.string().min(1)),
        source: z.string().min(1),
        verified: z.boolean(),
        notes: z.string().optional(),
      }),
    )
    .min(1),
});

export interface Building {
  code: string;
  name: string;
  lat: number;
  lon: number;
  aliases: string[];
  verified: boolean;
}

/**
 * Parse the buildings file's contents. Throws on a bad shape, a coordinate outside London, or
 * a code or alias that could match two buildings (compared case-insensitively).
 */
export function parseBuildings(json: unknown): Building[] {
  const data = BuildingsFile.parse(json);
  const owner = new Map<string, string>();
  for (const b of data.buildings) {
    for (const key of new Set([b.code, b.name, ...b.aliases].map((s) => s.toUpperCase()))) {
      const other = owner.get(key);
      if (other !== undefined) {
        throw new Error(`buildings: "${key}" names both ${other} and ${b.code}`);
      }
      owner.set(key, b.code);
    }
  }
  return data.buildings.map((b) => ({
    code: b.code,
    name: b.name,
    lat: b.lat,
    lon: b.lon,
    aliases: b.aliases,
    verified: b.verified,
  }));
}

export function loadBuildings(
  url = new URL('../../../data/campus/buildings.json', import.meta.url),
): Building[] {
  return parseBuildings(JSON.parse(readFileSync(url, 'utf8')));
}
