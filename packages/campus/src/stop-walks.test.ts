import { readFileSync } from 'node:fs';
import { distanceM } from '@busward/gtfs/geo';
import { parseStaticZip } from '@busward/gtfs/static';
import { describe, expect, it } from 'vitest';
import { BUILDING_STOP_RADIUS_M } from './building-stops.ts';
import { loadBuildings } from './load-buildings.ts';
import { loadStopWalks, parseStopWalks } from './stop-walks.ts';

const file = (buildings: unknown[] = []) => ({
  note: '',
  campus_id: 'western',
  attribution: '© OpenStreetMap contributors, ODbL 1.0',
  licence: 'ODbL-1.0',
  generated_on: '2026-12-07',
  source: { osm: 'test' },
  buildings,
});
const walkRow = {
  stop_id: 'NATSCI',
  stop_lat: 43.0123,
  stop_lon: -81.2755,
  distance_m: 70,
  time_s: 61,
  walk_minutes: 2,
};
const nsc = (walks: unknown[] = [walkRow]) => ({ code: 'NSC', lat: 43.0126, lon: -81.2759, walks });

describe('parseStopWalks', () => {
  it('reads each walk with the positions it was computed between', () => {
    expect(parseStopWalks(file([nsc()]))).toEqual({
      campusId: 'western',
      walks: [
        {
          buildingCode: 'NSC',
          stopId: 'NATSCI',
          walkMinutes: 2,
          buildingAt: { lat: 43.0126, lon: -81.2759 },
          stopAt: { lat: 43.0123, lon: -81.2755 },
        },
      ],
    });
  });

  it('refuses a file without the OSM attribution or the ODbL licence', () => {
    const noAttribution: Record<string, unknown> = file();
    delete noAttribution.attribution;
    expect(() => parseStopWalks(noAttribution)).toThrow();
    expect(() => parseStopWalks({ ...file(), attribution: '' })).toThrow();
    expect(() => parseStopWalks({ ...file(), licence: 'CC-BY-4.0' })).toThrow();
  });

  it('refuses unknown fields, a missing time, or negative or fractional values', () => {
    expect(() => parseStopWalks({ ...file(), extra: 1 })).toThrow();
    const noTime: Record<string, unknown> = { ...walkRow };
    delete noTime.time_s;
    expect(() => parseStopWalks(file([nsc([noTime])]))).toThrow();
    expect(() => parseStopWalks(file([nsc([{ ...walkRow, distance_m: -1 }])]))).toThrow();
    expect(() => parseStopWalks(file([nsc([{ ...walkRow, time_s: 60.5 }])]))).toThrow();
    expect(() => parseStopWalks(file([nsc([{ ...walkRow, stop_lat: 'x' }])]))).toThrow();
    expect(() => parseStopWalks('not a file')).toThrow();
  });

  it('refuses walk minutes that are not the time rounded up to the minute', () => {
    // 61 s is 2 minutes rounded up; 1 (rounded down) or 3 means the file was edited by hand.
    expect(() => parseStopWalks(file([nsc([{ ...walkRow, walk_minutes: 1 }])]))).toThrow(
      /rounded up/,
    );
    expect(() => parseStopWalks(file([nsc([{ ...walkRow, walk_minutes: 3 }])]))).toThrow(
      /rounded up/,
    );
    const exact = parseStopWalks(file([nsc([{ ...walkRow, time_s: 120, walk_minutes: 2 }])]));
    expect(exact.walks[0]?.walkMinutes).toBe(2);
  });

  it('refuses a building or a building-stop pair listed twice', () => {
    expect(() => parseStopWalks(file([nsc(), nsc([])]))).toThrow(/NSC is listed twice/);
    expect(() => parseStopWalks(file([nsc([walkRow, walkRow])]))).toThrow(
      /NSC\|NATSCI is listed twice/,
    );
  });
});

describe('the committed walks file', () => {
  const walks = loadStopWalks();
  const buildings = loadBuildings();

  it('is for the same campus and has a walk for every building', () => {
    expect(walks.campusId).toBe('western');
    const codes = new Set(walks.walks.map((w) => w.buildingCode));
    expect([...codes].sort()).toEqual(buildings.map((b) => b.code).sort());
  });

  it('was computed from the building positions in buildings.json (regenerate after H5)', () => {
    for (const w of walks.walks) {
      const b = buildings.find((x) => x.code === w.buildingCode);
      expect(b, w.buildingCode).toBeDefined();
      if (b !== undefined) expect(distanceM(w.buildingAt, b), w.buildingCode).toBeLessThan(1);
    }
  });

  it("matches the trimmed feed's stop positions and only lists stops within 600 m", () => {
    const stops = new Map(
      parseStaticZip(
        new Uint8Array(
          readFileSync(
            new URL('../../../data/fixtures/ltc/2026-11-30/static.zip', import.meta.url),
          ),
        ),
      ).stops.map((s) => [s.stopId, s]),
    );
    let checked = 0;
    for (const w of walks.walks) {
      expect(distanceM(w.buildingAt, w.stopAt)).toBeLessThanOrEqual(BUILDING_STOP_RADIUS_M);
      const s = stops.get(w.stopId);
      if (s === undefined) continue; // a stop on a route the fixture leaves out
      expect(distanceM(w.stopAt, s), w.stopId).toBeLessThan(1);
      checked++;
    }
    expect(checked).toBeGreaterThan(100);
  });
});
