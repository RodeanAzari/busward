import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tabIconFor, tabIcons, type IconShape } from './tab-icons';

// The icons must be the designed ones (DESIGN.md "Tab bar"), so they are compared with the
// SVGs in the reference screens rather than with a copy of themselves.

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

const attr = (tag: string, name: string): string => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  if (m?.[1] === undefined) throw new Error(`no ${name} in ${tag}`);
  return m[1];
};

/** Each tab's icon in a design screen's tab bar, by its label ("Today" → "today"); the bar is last. */
function designedIcons(screen: string): Map<string, { svg: string; shapes: IconShape[] }> {
  const html = read(`../../../../design/screens/${screen}.html`);
  const icons = new Map<string, { svg: string; shapes: IconShape[] }>();
  for (const m of html.matchAll(/(<svg[^>]*>)((?:(?!<\/svg>).)*)<\/svg>\s*([A-Za-z]+)\s*</gs)) {
    const [, svg = '', body = '', label = ''] = m;
    const shapes = [...body.matchAll(/<(path|circle|rect)\b[^>]*>/g)].map(
      ([tag, kind]): IconShape => {
        if (kind === 'path') return { kind, d: attr(tag, 'd') };
        if (kind === 'circle') {
          return { kind, cx: +attr(tag, 'cx'), cy: +attr(tag, 'cy'), r: +attr(tag, 'r') };
        }
        return {
          kind: 'rect',
          x: +attr(tag, 'x'),
          y: +attr(tag, 'y'),
          width: +attr(tag, 'width'),
          height: +attr(tag, 'height'),
          rx: +attr(tag, 'rx'),
        };
      },
    );
    icons.set(label.toLowerCase(), { svg, shapes });
  }
  return icons;
}

describe('tab icons (DESIGN.md, design/screens)', () => {
  it.each(['06-today', '10-stops', '11-settings', '16-schedule'])(
    'match the tab bar drawn in %s',
    (screen) => {
      const designed = designedIcons(screen);
      for (const [name, shapes] of Object.entries(tabIcons)) {
        const icon = designed.get(name);
        expect(icon, `${name} in ${screen}`).toBeDefined();
        expect(shapes, name).toEqual(icon?.shapes);
        // The stroke style TabIcon.tsx draws with.
        expect(icon?.svg).toContain('viewBox="0 0 24 24"');
        expect(icon?.svg).toContain('stroke-width="2"');
        expect(icon?.svg).toContain('fill="none"');
        expect(icon?.svg).toContain('width="22"');
      }
    },
  );

  it('has an icon for every tab in the tabs layout', () => {
    const layout = read('../app/(tabs)/_layout.tsx');
    const routes = [...layout.matchAll(/<Tabs\.Screen\s+name="([^"]+)"/g)].map((m) => m[1]);
    expect(routes).toEqual(['today', 'schedule', 'map', 'stops', 'settings']);
    for (const route of routes) expect(tabIconFor(route ?? ''), route).not.toBeNull();
  });

  // The live map ships at launch (DECISIONS 2026-12-25). `href: null` would hide a tab, and a
  // `__DEV__` branch would leave the screen out of a release build only, where no test looks.
  it('shows every tab, and the bus screen Map opens, in release builds', () => {
    for (const file of ['(tabs)/_layout.tsx', '(tabs)/map.tsx', 'bus/[id].tsx']) {
      expect(read(`../app/${file}`), file).not.toMatch(/__DEV__|href:|Redirect/);
    }
  });

  it('has no icon for an unknown route, including inherited object keys', () => {
    expect(tabIconFor('ride')).toBeNull();
    expect(tabIconFor('toString')).toBeNull();
  });
});
