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
  // Phase 1 has exactly four tabs (CLAUDE.md §16). Map is Phase 2 and exists only as a
  // development-build tab (devOnlyTab in _layout.tsx, checked in tab-icons.test.ts).
  it('the tab routes are Today, Schedule, Stops, Settings and the dev-only Map, with strings', () => {
    const dir = new URL('../app/(tabs)/', import.meta.url);
    const screens = readdirSync(dir)
      .filter((f) => f.endsWith('.tsx') && !f.startsWith('_'))
      .map((f) => f.replace(/\.tsx$/, ''))
      .sort();
    expect(screens).toEqual(['map', 'schedule', 'settings', 'stops', 'today']);
    expect(Object.keys(en.tabs).sort()).toEqual(screens);
  });
});
