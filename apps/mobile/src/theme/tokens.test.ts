import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fontFamilies, lightColours, type, type Colours } from './tokens';

// The spec is docs/DESIGN.md. These tests read it, so a token that drifts from the design (or a
// design change not carried into the tokens) fails here.
const designMd = readFileSync(new URL('../../../../docs/DESIGN.md', import.meta.url), 'utf8');

function designColours(): Map<string, string> {
  const section = designMd.split('## Colour tokens')[1]?.split('\nContrast')[0] ?? '';
  const found = new Map<string, string>();
  for (const line of section.split('\n')) {
    // Rows look like: | `bg` | `#F7F3FF` | ... or | `chipBg` / `chipInk` | `#EDE4FF` / `#4C1D95` | ...
    const cells = line.split('|').map((c) => c.trim());
    const names = [...(cells[1] ?? '').matchAll(/`(\w+)`/g)].map((m) => m[1]);
    const values = [...(cells[2] ?? '').matchAll(/`(#[0-9A-Fa-f]{6})`/g)].map((m) => m[1]);
    names.forEach((name, i) => {
      const value = values[i];
      if (name !== undefined && value !== undefined) found.set(name, value.toUpperCase());
    });
  }
  return found;
}

// WCAG 2.x relative luminance and contrast ratio.
function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('colour tokens', () => {
  it('match every colour in DESIGN.md exactly, with none missing or extra', () => {
    const spec = designColours();
    expect(spec.size).toBe(16); // guards the parser itself
    expect(Object.fromEntries(Object.entries(lightColours))).toEqual(Object.fromEntries(spec));
  });

  const c = lightColours;
  const textPairs: [keyof Colours, keyof Colours][] = [
    ['ink', 'bg'],
    ['ink', 'card'],
    ['muted', 'bg'],
    ['muted', 'card'],
    ['onAccent', 'accent'],
    ['accent', 'card'],
    ['accent', 'bg'],
    ['chipInk', 'chipBg'],
    ['tagInk', 'tagBg'],
    ['promptInk', 'promptBg'],
    ['good', 'card'],
    ['good', 'bg'],
    ['warn', 'card'],
  ];
  it.each(textPairs)('%s on %s meets 4.5:1 for text (CLAUDE.md §8)', (fg, bg) => {
    expect(contrast(c[fg], c[bg])).toBeGreaterThanOrEqual(4.5);
  });

  it.each([['bg'], ['card']] as const)('control borders on %s meet 3:1', (bg) => {
    expect(contrast(c.control, c[bg])).toBeGreaterThanOrEqual(3);
  });

  it('contrast helper agrees with a known WCAG value', () => {
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
  });
});

describe('type scale', () => {
  it('never goes below 11 pt (DESIGN.md "Type")', () => {
    for (const style of Object.values(type)) expect(style.fontSize).toBeGreaterThanOrEqual(11);
  });

  it('uses Sora for display roles and Inter for the rest', () => {
    for (const [role, style] of Object.entries(type)) {
      const display = ['heroNumeral', 'screenTitle', 'cardHeadline'].includes(role);
      expect(style.fontFamily.startsWith(display ? 'Sora_' : 'Inter_'), role).toBe(true);
    }
  });
});

describe('font families', () => {
  // useFonts registers each file under its export name, and @expo-google-fonts names each file
  // after that export, so every family must exist as <package>/<weight>/<family>.ttf.
  const require = createRequire(import.meta.url);
  it.each(Object.values(fontFamilies))('%s is a bundled font file', (family) => {
    const [name, weight] = family.split('_') as [string, string];
    const pkg = dirname(require.resolve(`@expo-google-fonts/${name.toLowerCase()}/package.json`));
    expect(existsSync(join(pkg, weight, `${family}.ttf`))).toBe(true);
  });
});
