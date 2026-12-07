import { describe, expect, it } from 'vitest';
import { Places, type Place } from '../../../../packages/shared/src/api';
import { canAddStop, MAX_HOME_STOPS, withStopAdded, withStopRemoved, withWalk } from './places';

const p = (stop_id: string, walk_minutes = 4): Place => ({ stop_id, walk_minutes, label: null });

describe('home stop list edits (CLAUDE.md §5.1: up to 3)', () => {
  it('matches the server limit: three are accepted, four are not', () => {
    const three = [p('a'), p('b'), p('c')];
    expect(MAX_HOME_STOPS).toBe(3);
    expect(Places.safeParse({ places: three }).success).toBe(true);
    expect(Places.safeParse({ places: [...three, p('d')] }).success).toBe(false);
  });

  it('adds a stop at the default 4-minute walk, at the end', () => {
    const next = withStopAdded([p('a', 7)], 'b');
    expect(next).toEqual([p('a', 7), p('b', 4)]);
    expect(Places.safeParse({ places: next }).success).toBe(true);
  });

  it('adds a stop at a given walk ("Stops near me" estimate)', () => {
    const next = withStopAdded([p('a', 7)], 'b', 12);
    expect(next).toEqual([p('a', 7), p('b', 12)]);
    expect(Places.safeParse({ places: next }).success).toBe(true);
  });

  it('refuses a fourth stop or a repeat', () => {
    const three = [p('a'), p('b'), p('c')];
    expect(canAddStop(three)).toBe(false);
    expect(withStopAdded(three, 'd')).toBeNull();
    expect(withStopAdded([p('a')], 'a')).toBeNull();
  });

  it('removes a stop but never the last one', () => {
    expect(withStopRemoved([p('a'), p('b')], 'a')).toEqual([p('b')]);
    expect(withStopRemoved([p('a')], 'a')).toBeNull();
    expect(withStopRemoved([p('a'), p('b')], 'z')).toBeNull();
  });

  it('changes only that stop’s walk, within the server bounds', () => {
    expect(withWalk([p('a'), p('b')], 'b', 9)).toEqual([p('a'), p('b', 9)]);
    expect(withWalk([p('a')], 'a', 4)).toBeNull(); // unchanged: no request
    expect(withWalk([p('a')], 'a', 61)).toBeNull();
    expect(withWalk([p('a')], 'a', -1)).toBeNull();
    expect(withWalk([p('a')], 'a', 2.5)).toBeNull();
    expect(withWalk([p('a')], 'z', 5)).toBeNull();
    expect(Places.safeParse({ places: withWalk([p('a')], 'a', 60) }).success).toBe(true);
    expect(Places.safeParse({ places: withWalk([p('a')], 'a', 0) }).success).toBe(true);
  });
});
