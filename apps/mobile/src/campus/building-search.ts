import type { Building } from '@busward/campus/buildings';

// Search for the building picker: by code or alias ("SEB", "bgsb") or by any part of the name
// ("spencer"). Closest matches first: an exact code or alias, then a code or alias that starts
// with the query, then a name word that does, then a name that contains it anywhere.

const norm = (s: string) => s.trim().toUpperCase();

function rank(b: Building, q: string): number | null {
  const codes = [b.code, ...b.aliases].map(norm);
  const name = norm(b.name);
  if (codes.includes(q)) return 0;
  if (codes.some((c) => c.startsWith(q))) return 1;
  if (name.split(/[^A-Z0-9&]+/).some((w) => w.startsWith(q))) return 2;
  if (name.includes(q)) return 3;
  return null;
}

/** Buildings matching `query`, best first, then by name; every building for an empty query. */
export function searchBuildings(query: string, buildings: readonly Building[]): Building[] {
  const q = norm(query);
  const byName = (a: Building, b: Building) => a.name.localeCompare(b.name);
  if (q === '') return [...buildings].sort(byName);
  return buildings
    .map((b) => ({ b, r: rank(b, q) }))
    .filter((x): x is { b: Building; r: number } => x.r !== null)
    .sort((x, y) => x.r - y.r || byName(x.b, y.b))
    .map((x) => x.b);
}
