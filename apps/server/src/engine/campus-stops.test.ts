import { describe, expect, it } from 'vitest';
import { createCampusStops, loadCampusSource } from './campus-stops.ts';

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

// What /today's `campus_data` is built from: the student is told when a trip rests on a guess.
describe('isVerified', () => {
  const source = loadCampusSource();

  it('is true for a building a founder has checked, by code or alias', () => {
    const campus = createCampusStops(source);
    expect(campus.isVerified('MC')).toBe(true);
    expect(campus.isVerified(' middlesex college ')).toBe(true);
  });

  it('is false for a row nobody has checked yet, and only for that row', () => {
    const campus = createCampusStops({
      ...source,
      buildings: source.buildings.map((b) => (b.code === 'MC' ? { ...b, verified: false } : b)),
    });
    expect(campus.isVerified('MC')).toBe(false);
    expect(campus.isVerified('NSC')).toBe(true);
  });

  it('is false for a code not in the file, whose stops are the stand-in ones', () => {
    expect(createCampusStops(source).isVerified('NS')).toBe(false);
  });
});
