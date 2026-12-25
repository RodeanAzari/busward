import { loadBuildings } from '@busward/campus';
import { describe, expect, it } from 'vitest';
import { buildings as bundled } from './buildings';
import { searchBuildings } from './building-search';

const ALL = loadBuildings();
const codes = (q: string) => searchBuildings(q, ALL).map((b) => b.code);

describe('the bundled building list', () => {
  it('is the same list the server loads', () => {
    expect(bundled).toEqual(ALL);
  });
});

describe('searchBuildings', () => {
  it('finds a building by its code or alias in any case, exact match first', () => {
    expect(codes('seb')[0]).toBe('SEB');
    expect(codes('BGSB')[0]).toBe('B&GS');
    expect(codes('b&gs')[0]).toBe('B&GS');
  });

  it('finds a building by any word of its name', () => {
    expect(codes('spencer')).toEqual(expect.arrayContaining(['SEB', 'LB']));
    expect(codes('weldon')).toEqual(['WL']);
  });

  it('ranks a code that starts with the query above a name that merely contains it', () => {
    // "Education" contains "uc" in the middle of a word.
    const r = codes('uc');
    expect(r.slice(0, 2)).toEqual(['UC', 'UCC']);
    expect(r).toContain('FEB');
    expect(r.indexOf('FEB')).toBeGreaterThan(1);
  });

  it('lists every building by name for an empty query, and none for nonsense', () => {
    const all = searchBuildings('  ', ALL);
    expect(all).toHaveLength(ALL.length);
    expect(all.map((b) => b.name)).toEqual(
      [...ALL.map((b) => b.name)].sort((a, b) => a.localeCompare(b)),
    );
    expect(codes('qqqq')).toEqual([]);
  });
});
