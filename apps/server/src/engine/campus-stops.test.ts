import { describe, expect, it } from 'vitest';
import { createCampusStops } from './campus-stops.ts';

// Building positions for the walk-instead hint (§5.2 step 6), from data/campus/buildings.json.
describe('positionOf', () => {
  const campus = createCampusStops();
  // Middlesex College as the buildings file gives it.
  const MC = { lat: 43.009531, lon: -81.270281 };

  it("gives a building's position by its code", () => {
    expect(campus.positionOf('MC')).toEqual(MC);
  });

  it('resolves codes the way the campus stops do: any case, trimmed, or an alias', () => {
    expect(campus.positionOf(' mc ')).toEqual(MC);
    expect(campus.positionOf('Middlesex College')).toEqual(MC);
  });

  it('has no position for a code not in the file', () => {
    // "NS" was the unverified seed code; the file says NSC.
    expect(campus.positionOf('NS')).toBeUndefined();
    expect(campus.positionOf('')).toBeUndefined();
  });
});
