import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LONDON_BOUNDS, parseBuildings } from './buildings.ts';
import { loadBuildings } from './load-buildings.ts';

type RawFile = { buildings: Record<string, unknown>[] };
const raw = () =>
  JSON.parse(
    readFileSync(new URL('../../../data/campus/buildings.json', import.meta.url), 'utf8'),
  ) as RawFile;

/** Great-circle distance in metres. */
function metres(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

describe('buildings file', () => {
  const buildings = loadBuildings();
  const byCode = new Map(buildings.map((b) => [b.code, b]));

  it('has unique codes', () => {
    expect(byCode.size).toBe(buildings.length);
  });

  it('every row is inside London and within 3 km of the campus centre', () => {
    // Campus centre used for the stand-in stops (data/campus/stand-in-stops.json).
    const centre = { lat: 43.0089, lon: -81.2737 };
    for (const b of buildings) {
      expect(b.lat).toBeGreaterThan(LONDON_BOUNDS.minLat);
      expect(b.lat).toBeLessThan(LONDON_BOUNDS.maxLat);
      expect(b.lon).toBeGreaterThan(LONDON_BOUNDS.minLon);
      expect(b.lon).toBeLessThan(LONDON_BOUNDS.maxLon);
      expect(metres(b, centre), b.code).toBeLessThan(3000);
    }
  });

  it('a founder has checked all 41 rows (2026-12-25), and each names its source', () => {
    expect(buildings).toHaveLength(41);
    for (const b of buildings) expect(b.verified, b.code).toBe(true);
    for (const row of raw().buildings) expect(row.source, String(row.code)).toBeTruthy();
  });

  it('includes the engineering, science and core teaching buildings', () => {
    for (const code of ['SEB', 'TEB', 'ACEB', 'CMLP', 'MC', 'NCB', 'NSC', 'PAB', 'SSC', 'UCC']) {
      expect(byCode.has(code), code).toBe(true);
    }
  });

  it('includes the affiliates', () => {
    expect(byCode.get('HUC')?.name).toBe('Huron University College');
    expect(byCode.get('KUC')?.name).toBe("King's University College");
  });

  it('places buildings Western puts side by side close together', () => {
    // SEB, TEB and ACEB form the engineering complex; Huron and King's are across campus.
    const at = (c: string) => {
      const b = byCode.get(c);
      if (!b) throw new Error(c);
      return b;
    };
    expect(metres(at('SEB'), at('TEB'))).toBeLessThan(250);
    expect(metres(at('TEB'), at('ACEB'))).toBeLessThan(250);
    expect(metres(at('HUC'), at('KUC'))).toBeGreaterThan(1500);
  });
});

describe('parseBuildings refuses bad data', () => {
  it('a duplicate code', () => {
    const j = raw();
    const first = j.buildings[0];
    if (!first) throw new Error('fixture');
    j.buildings.push({ ...first });
    expect(() => parseBuildings(j)).toThrow(/names both/);
  });

  it('an alias that matches another building, ignoring case', () => {
    const j = raw();
    const [a, b] = j.buildings;
    if (!a || !b) throw new Error('fixture');
    b.aliases = [String(a.code).toLowerCase()];
    expect(() => parseBuildings(j)).toThrow(/names both/);
  });

  it('coordinates outside London, or swapped lat/lon', () => {
    const far = raw();
    const f = far.buildings[0];
    if (!f) throw new Error('fixture');
    f.lat = 43.65; // Toronto, north of London
    expect(() => parseBuildings(far)).toThrow();
    f.lat = 42.5; // Lake Erie, south of London
    expect(() => parseBuildings(far)).toThrow();
    const swapped = raw();
    const s = swapped.buildings[0];
    if (!s) throw new Error('fixture');
    [s.lat, s.lon] = [s.lon, s.lat];
    expect(() => parseBuildings(swapped)).toThrow();
  });

  it('a missing source or an unknown field', () => {
    const j = raw();
    const b = j.buildings[0];
    if (!b) throw new Error('fixture');
    delete b.source;
    expect(() => parseBuildings(j)).toThrow();
    const extra = raw();
    const e = extra.buildings[0];
    if (!e) throw new Error('fixture');
    e.floor = 2;
    expect(() => parseBuildings(extra)).toThrow();
  });
});
