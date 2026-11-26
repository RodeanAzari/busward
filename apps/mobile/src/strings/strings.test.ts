import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { en } from './en';

function leaves(value: unknown, path = ''): [string, unknown][] {
  if (typeof value !== 'object' || value === null) return [[path, value]];
  return Object.entries(value).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k));
}

describe('strings', () => {
  it('every entry is a non-empty string', () => {
    for (const [path, value] of leaves(en)) {
      expect(typeof value, path).toBe('string');
      expect((value as string).trim(), path).not.toBe('');
    }
  });

  it('every tab has a title and a screen-reader label', () => {
    for (const tab of Object.values(en.tabs)) {
      expect(tab.title).not.toBe('');
      expect(tab.accessibilityLabel.startsWith(tab.title)).toBe(true);
    }
  });
});

describe('tabs', () => {
  // Phase 1 has exactly four tabs (CLAUDE.md §16). Map joins in Phase 2; a Map screen here at
  // launch would ship a later-phase feature.
  it('the tab routes are exactly Today, Schedule, Stops and Settings, each with strings', () => {
    const dir = new URL('../app/(tabs)/', import.meta.url);
    const screens = readdirSync(dir)
      .filter((f) => f.endsWith('.tsx') && !f.startsWith('_'))
      .map((f) => f.replace(/\.tsx$/, ''))
      .sort();
    expect(screens).toEqual(['schedule', 'settings', 'stops', 'today']);
    expect(Object.keys(en.tabs).sort()).toEqual(screens);
  });
});
