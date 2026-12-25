import { readFileSync } from 'node:fs';
import { parseStaticZip, type Stop } from '@busward/gtfs/static';
import { describe, expect, it } from 'vitest';
import {
  BUILDING_STOP_RADIUS_M,
  buildingStops,
  campusStopLookup,
  loadStopOverrides,
  parseStopOverrides,
  stopsNear,
  WALK_POSITION_TOLERANCE_M,
  type StopOverride,
} from './building-stops.ts';
import type { Building } from './buildings.ts';
import { loadBuildings } from './load-buildings.ts';
import { loadStandInStops } from './stand-in.ts';
import type { StopWalk } from './stop-walks.ts';

// Real stops from the trimmed LTC feed (routes 02 and 13, in force from 2026-11-29) and the real
// buildings file. Expected stops, distances and walk minutes were computed independently (Python
// haversine, R = 6 371 008.8 m, then ceil(m × 1.3 / 80)) before this code was written.
const STOPS: Stop[] = parseStaticZip(
  new Uint8Array(
    readFileSync(new URL('../../../data/fixtures/ltc/2026-11-30/static.zip', import.meta.url)),
  ),
).stops;
const BUILDINGS = loadBuildings();
const building = (code: string): Building => {
  const b = BUILDINGS.find((x) => x.code === code);
  if (!b) throw new Error(code);
  return b;
};
const stop = (id: string): Stop => {
  const s = STOPS.find((x) => x.stopId === id);
  if (!s) throw new Error(id);
  return s;
};
const ids = (list: readonly { stopId: string }[]) => list.map((s) => s.stopId);
const NO_OVERRIDES: StopOverride[] = [];

describe('stopsNear (§4.5: stops within 600 m, walk = ceil(m × 1.3 / 80))', () => {
  it('lists the nearest real stops first, with §4.5 walking minutes', () => {
    // NSC: NATSCI 39 m, UNIVHOS2 243 m, MIDDPERT 333 m, DELAHALL 348 m, … (10 in this feed).
    const near = stopsNear(building('NSC'), STOPS);
    expect(near).toHaveLength(10);
    expect(near.slice(0, 4)).toEqual([
      { stopId: 'NATSCI', walkMin: 1 },
      { stopId: 'UNIVHOS2', walkMin: 4 },
      { stopId: 'MIDDPERT', walkMin: 6 },
      { stopId: 'DELAHALL', walkMin: 6 },
    ]);
  });

  it('keeps each direction of travel as its own stop (§4.2)', () => {
    // Middlesex College: Delaware Hall NB (DELAHALL, 98 m) and SB (DELAHAL2, 115 m).
    expect(stopsNear(building('MC'), STOPS).slice(0, 3)).toEqual([
      { stopId: 'DELAHALL', walkMin: 2 },
      { stopId: 'DELAHAL2', walkMin: 2 },
      { stopId: 'MIDDPERT', walkMin: 3 },
    ]);
  });

  it("finds King's only the three Richmond stops, all past 500 m", () => {
    expect(stopsNear(building('KUC'), STOPS)).toEqual([
      { stopId: 'UNIVRIC1', walkMin: 9 },
      { stopId: 'RICHHUR1', walkMin: 9 },
      { stopId: 'RICHHUR2', walkMin: 9 },
    ]);
  });

  it('includes a stop at 600 m and leaves out one just past it', () => {
    const at = stop('NATSCI');
    const metresPerDegLat = (6_371_008.8 * Math.PI) / 180;
    const north = (m: number) => ({ lat: at.lat + m / metresPerDegLat, lon: at.lon });
    expect(BUILDING_STOP_RADIUS_M).toBe(600);
    // 599.9 m × 1.3 / 80 = 9.75 → 10.
    expect(stopsNear(north(599.9), [at])).toEqual([{ stopId: 'NATSCI', walkMin: 10 }]);
    expect(stopsNear(north(600.1), [at])).toEqual([]);
  });

  it('ignores stations and entrances (location_type ≠ 0)', () => {
    const station = { ...stop('NATSCI'), stopId: 'STATION', locationType: 1 };
    expect(stopsNear(building('NSC'), [station, stop('NATSCI')])).toEqual([
      { stopId: 'NATSCI', walkMin: 1 },
    ]);
  });

  it('breaks distance ties by stop id, whatever the input order', () => {
    const a = { ...stop('NATSCI'), stopId: 'B' };
    const b = { ...stop('NATSCI'), stopId: 'A' };
    expect(ids(stopsNear(building('NSC'), [a, b]))).toEqual(['A', 'B']);
  });

  it('is empty with no stops', () => {
    expect(stopsNear(building('NSC'), [])).toEqual([]);
  });
});

describe('buildingStops', () => {
  it('every building in the file has at least one stop in this feed', () => {
    const { byCode } = buildingStops(BUILDINGS, STOPS, NO_OVERRIDES);
    expect(byCode.size).toBe(BUILDINGS.length);
    for (const b of BUILDINGS) expect(byCode.get(b.code)?.length, b.code).toBeGreaterThan(0);
  });

  const override = (o: Partial<StopOverride>): StopOverride => ({
    buildingCode: 'NSC',
    stopId: 'NATSCI',
    walkMinutes: null,
    ...o,
  });

  it('an override with no walk minutes removes that stop from that building only', () => {
    const { byCode } = buildingStops(BUILDINGS, STOPS, [override({})]);
    expect(ids(byCode.get('NSC') ?? [])).not.toContain('NATSCI');
    expect(byCode.get('NSC')).toHaveLength(9);
    expect(ids(byCode.get('KB') ?? [])).toContain('NATSCI');
  });

  it('an override with walk minutes replaces the estimate and keeps the order by walk', () => {
    const { byCode } = buildingStops(BUILDINGS, STOPS, [override({ walkMinutes: 12 })]);
    const nsc = byCode.get('NSC') ?? [];
    expect(nsc).toContainEqual({ stopId: 'NATSCI', walkMin: 12 });
    expect(nsc[0]).toEqual({ stopId: 'UNIVHOS2', walkMin: 4 });
  });

  it('an override can add a feed stop beyond 600 m (a short cut the straight line misses)', () => {
    // KUC is about 1.4 km from NATSCI.
    const { byCode } = buildingStops(BUILDINGS, STOPS, [
      override({ buildingCode: 'KUC', walkMinutes: 20 }),
    ]);
    expect(byCode.get('KUC')).toEqual([
      { stopId: 'UNIVRIC1', walkMin: 9 },
      { stopId: 'RICHHUR1', walkMin: 9 },
      { stopId: 'RICHHUR2', walkMin: 9 },
      { stopId: 'NATSCI', walkMin: 20 },
    ]);
  });

  it('reports overrides naming a stop or building the data does not have, and skips them', () => {
    const gone = override({ stopId: 'NOSUCHSTOP', walkMinutes: 3 });
    const noBuilding = override({ buildingCode: 'ZZZ' });
    const { byCode, unmatched } = buildingStops(BUILDINGS, STOPS, [gone, noBuilding]);
    expect(unmatched).toEqual([gone, noBuilding]);
    expect(byCode.get('NSC')).toEqual(stopsNear(building('NSC'), STOPS));
  });
});

describe('buildingStops with generated walks (path minutes beat the estimate, overrides win)', () => {
  // NSC's straight-line list starts NATSCI 1, UNIVHOS2 4, MIDDPERT 6, DELAHALL 6 (above).
  const metresPerDegLat = (6_371_008.8 * Math.PI) / 180;
  const north = (at: { lat: number; lon: number }, m: number) => ({
    lat: at.lat + m / metresPerDegLat,
    lon: at.lon,
  });
  const walk = (o: Partial<StopWalk> = {}): StopWalk => ({
    buildingCode: 'NSC',
    stopId: 'NATSCI',
    walkMinutes: 7,
    buildingAt: { lat: building('NSC').lat, lon: building('NSC').lon },
    stopAt: { lat: stop('NATSCI').lat, lon: stop('NATSCI').lon },
    ...o,
  });

  it('uses the generated minutes for that pair and re-sorts by them; others keep the estimate', () => {
    const { byCode, staleWalks } = buildingStops(BUILDINGS, STOPS, NO_OVERRIDES, [walk()]);
    const nsc = byCode.get('NSC') ?? [];
    expect(nsc[0]).toEqual({ stopId: 'UNIVHOS2', walkMin: 4 });
    expect(nsc).toContainEqual({ stopId: 'NATSCI', walkMin: 7 });
    const minutes = nsc.map((s) => s.walkMin);
    expect(minutes).toEqual([...minutes].sort((x, y) => x - y));
    expect(nsc).toHaveLength(10);
    expect(staleWalks).toEqual([]);
  });

  it('applies a walk only to its own building', () => {
    const { byCode } = buildingStops(BUILDINGS, STOPS, NO_OVERRIDES, [walk()]);
    const kb = buildingStops(BUILDINGS, STOPS, NO_OVERRIDES).byCode.get('KB');
    expect(byCode.get('KB')).toEqual(kb);
  });

  it('can make a stop quicker than its straight-line estimate', () => {
    const { byCode } = buildingStops(BUILDINGS, STOPS, NO_OVERRIDES, [
      walk({ stopId: 'MIDDPERT', stopAt: stop('MIDDPERT'), walkMinutes: 2 }),
    ]);
    expect(byCode.get('NSC')?.slice(0, 3)).toEqual([
      { stopId: 'NATSCI', walkMin: 1 },
      { stopId: 'MIDDPERT', walkMin: 2 },
      { stopId: 'UNIVHOS2', walkMin: 4 },
    ]);
  });

  it('does not add a stop beyond 600 m: which stops count is still the straight line', () => {
    const { byCode } = buildingStops(BUILDINGS, STOPS, NO_OVERRIDES, [
      walk({ buildingCode: 'KUC', buildingAt: building('KUC'), walkMinutes: 3 }),
    ]);
    expect(ids(byCode.get('KUC') ?? [])).not.toContain('NATSCI');
  });

  it('an override replaces generated minutes, and a null override still removes the stop', () => {
    const minutes = buildingStops(
      BUILDINGS,
      STOPS,
      [{ buildingCode: 'NSC', stopId: 'NATSCI', walkMinutes: 3 }],
      [walk()],
    );
    expect(minutes.byCode.get('NSC')).toContainEqual({ stopId: 'NATSCI', walkMin: 3 });
    expect(minutes.byCode.get('NSC')).not.toContainEqual({ stopId: 'NATSCI', walkMin: 7 });
    const removed = buildingStops(
      BUILDINGS,
      STOPS,
      [{ buildingCode: 'NSC', stopId: 'NATSCI', walkMinutes: null }],
      [walk()],
    );
    expect(ids(removed.byCode.get('NSC') ?? [])).not.toContain('NATSCI');
  });

  it('ignores and reports a walk whose building or stop has moved more than 10 m', () => {
    expect(WALK_POSITION_TOLERANCE_M).toBe(10);
    const buildingMoved = walk({ buildingAt: north(building('NSC'), 10.5) });
    const stopMoved = walk({ stopId: 'MIDDPERT', stopAt: north(stop('MIDDPERT'), -10.5) });
    const { byCode, staleWalks } = buildingStops(BUILDINGS, STOPS, NO_OVERRIDES, [
      buildingMoved,
      stopMoved,
    ]);
    expect(byCode.get('NSC')).toEqual(stopsNear(building('NSC'), STOPS));
    expect(staleWalks).toHaveLength(2);
    expect(staleWalks).toEqual(expect.arrayContaining([buildingMoved, stopMoved]));
  });

  it('keeps using a walk whose ends moved less than 10 m', () => {
    const { byCode, staleWalks } = buildingStops(BUILDINGS, STOPS, NO_OVERRIDES, [
      walk({ buildingAt: north(building('NSC'), 9.5), stopAt: north(stop('NATSCI'), -9.5) }),
    ]);
    expect(byCode.get('NSC')).toContainEqual({ stopId: 'NATSCI', walkMin: 7 });
    expect(staleWalks).toEqual([]);
  });
});

describe('campusStopLookup', () => {
  const fallback = loadStandInStops();
  const { byCode } = buildingStops(BUILDINGS, STOPS, NO_OVERRIDES);
  const lookup = campusStopLookup(BUILDINGS, byCode, fallback);

  it('gives a known building its own stops', () => {
    expect(lookup('NSC')).toBe(byCode.get('NSC'));
  });

  it('matches codes and aliases without regard to case', () => {
    expect(lookup('nsc')).toBe(byCode.get('NSC'));
    expect(lookup('BGSB')).toBe(byCode.get('B&GS'));
  });

  it('falls back to the stand-in campus stops for a code not in the buildings file', () => {
    // "NS" is the old seed code; the file has NSC. Typed codes are free text (M2 adds a picker).
    expect(lookup('NS')).toBe(fallback);
    expect(lookup('')).toBe(fallback);
  });

  it('gives a known building with no stop nothing (NO_ROUTE), not stops far away', () => {
    const empty = new Map([...byCode, ['KUC', []]]);
    expect(campusStopLookup(BUILDINGS, empty, fallback)('KUC')).toEqual([]);
  });
});

describe('stop overrides file', () => {
  it('loads the committed file, which has no corrections yet', () => {
    expect(loadStopOverrides()).toEqual({ campusId: 'western', overrides: [] });
  });

  const base = { note: '', campus_id: 'western', overrides: [] as unknown[] };
  const row = {
    building_code: 'NSC',
    stop_id: 'NATSCI',
    walk_minutes: 2,
    reason: 'measured on foot',
    checked_by: 'founder',
    checked_on: '2026-12-04',
  };

  it('parses a correction', () => {
    expect(parseStopOverrides({ ...base, overrides: [row] }).overrides).toEqual([
      { buildingCode: 'NSC', stopId: 'NATSCI', walkMinutes: 2 },
    ]);
    expect(
      parseStopOverrides({ ...base, overrides: [{ ...row, walk_minutes: null }] }).overrides,
    ).toEqual([{ buildingCode: 'NSC', stopId: 'NATSCI', walkMinutes: null }]);
  });

  it('refuses a correction without a reason, a bad walk, or two for the same pair', () => {
    expect(() => parseStopOverrides({ ...base, overrides: [{ ...row, reason: '' }] })).toThrow();
    expect(() =>
      parseStopOverrides({ ...base, overrides: [{ ...row, walk_minutes: -1 }] }),
    ).toThrow();
    expect(() =>
      parseStopOverrides({ ...base, overrides: [{ ...row, walk_minutes: 1.5 }] }),
    ).toThrow();
    expect(() => parseStopOverrides({ ...base, overrides: [row, row] })).toThrow(/twice/);
  });
});
