// Reads the buildings file from disk (server and tests). The phone bundles the JSON instead and
// imports the pure parser from '@busward/campus/buildings', which must not pull in node:fs.

import { readFileSync } from 'node:fs';
import { parseBuildings, type Building } from './buildings.ts';

export function loadBuildings(
  url = new URL('../../../data/campus/buildings.json', import.meta.url),
): Building[] {
  return parseBuildings(JSON.parse(readFileSync(url, 'utf8')));
}
