import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildings } from '../campus/buildings';
import {
  boundsOf,
  centreOf,
  inBounds,
  initialView,
  MAP_BOUNDS,
  MAP_CENTRE,
  type LngLat,
} from './area';

// Real places: Natural Sciences Centre (data/campus/buildings.json) and Richmond at Cheapside
// NB (LTC stop RICHCHE1, data/fixtures/ltc/2026-11-30 stops.txt).
const NSC: LngLat = [-81.273165, 43.01052];
const RICHCHE1: LngLat = [-81.256205, 43.001527];

describe('map area', () => {
  it('is the same box the tile script cuts', () => {
    const script = readFileSync(
      new URL('../../../../scripts/map-tiles.sh', import.meta.url),
      'utf8',
    );
    const box = /^BBOX="([^"]+)"/m.exec(script)?.[1];
    expect(box?.split(',').map(Number)).toEqual([...MAP_BOUNDS]);
  });

  it('holds every campus building', () => {
    expect(buildings.length).toBeGreaterThan(0);
    for (const b of buildings) expect(inBounds([b.lon, b.lat]), b.code).toBe(true);
  });

  it('inBounds includes the edges and nothing past them', () => {
    expect(inBounds([-81.45, 42.85])).toBe(true);
    expect(inBounds([-81.05, 43.1])).toBe(true);
    expect(inBounds([-81.4501, 43])).toBe(false);
    expect(inBounds([-81.2, 43.1001])).toBe(false);
    // Swapped lon/lat, a common data mistake.
    expect(inBounds([NSC[1], NSC[0]])).toBe(false);
  });
});

describe('boundsOf / centreOf', () => {
  it('are null for no points', () => {
    expect(boundsOf([])).toBeNull();
    expect(centreOf([])).toBeNull();
  });

  it('a single point is its own box and centre', () => {
    expect(boundsOf([NSC])).toEqual([NSC[0], NSC[1], NSC[0], NSC[1]]);
    expect(centreOf([NSC])).toEqual(NSC);
  });

  it('is the middle of the box, not the average', () => {
    // Three points at one corner and one at the other: the average would sit near the cluster.
    const pts: LngLat[] = [
      [0, 0],
      [0, 0],
      [0, 0],
      [4, 2],
    ];
    expect(boundsOf(pts)).toEqual([0, 0, 4, 2]);
    expect(centreOf(pts)).toEqual([2, 1]);
  });

  it('keeps west/south as the minimums with negative longitudes', () => {
    expect(boundsOf([RICHCHE1, NSC])).toEqual([NSC[0], RICHCHE1[1], RICHCHE1[0], NSC[1]]);
  });
});

describe('initialView', () => {
  it('centres on campus when the student has no stops to show', () => {
    expect(initialView([NSC], [])).toEqual({ kind: 'centre', centre: NSC });
  });

  it('opens on the real campus, inside the tiles', () => {
    const campus = buildings.map((b): LngLat => [b.lon, b.lat]);
    const view = initialView(campus, []);
    expect(view.kind).toBe('centre');
    if (view.kind === 'centre') expect(inBounds(view.centre)).toBe(true);
  });

  it('fits campus and the stops together', () => {
    expect(initialView([NSC], [RICHCHE1])).toEqual({
      kind: 'bounds',
      bounds: [NSC[0], RICHCHE1[1], RICHCHE1[0], NSC[1]],
    });
  });

  it('leaves out points outside the tiles', () => {
    expect(initialView([NSC], [[0, 0]])).toEqual({ kind: 'centre', centre: NSC });
    expect(initialView([[0, 0]], [])).toEqual({ kind: 'centre', centre: MAP_CENTRE });
  });
});
