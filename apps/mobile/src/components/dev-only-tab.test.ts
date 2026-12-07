import { describe, expect, it } from 'vitest';
import { devOnlyTab } from './dev-only-tab';

// CLAUDE.md §1: a later-phase tab must not appear in a launch build. In expo-router, `href: null`
// hides a tab and redirects links to it; leaving `href` out keeps the tab.
describe('devOnlyTab', () => {
  it('hides the tab in a release build', () => {
    expect(devOnlyTab(false)).toEqual({ href: null });
  });
  it('leaves the tab alone in a development build', () => {
    expect(devOnlyTab(true)).toEqual({});
    expect('href' in devOnlyTab(true)).toBe(false);
  });
});
