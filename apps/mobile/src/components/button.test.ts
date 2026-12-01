import { describe, expect, it } from 'vitest';
import { contrast } from '../theme/contrast';
import { lightColours as c, radii } from '../theme/tokens';
import { buttonAppearance, type ButtonSize, type ButtonVariant } from './button';

const variants: ButtonVariant[] = ['primary', 'secondary', 'text', 'prompt'];
const sizes: ButtonSize[] = ['regular', 'compact'];
const all = variants.flatMap((v) => sizes.map((s) => [v, s] as const));

// A transparent button can sit on the page, a card or a pink prompt card ("Resume", "Leave
// demo"), so it must pass on all three.
const surfaces = (bg: keyof typeof c | null) =>
  bg === null ? (['bg', 'card', 'promptBg'] as const) : [bg];

describe('buttonAppearance', () => {
  it.each(all)('%s %s is at least 44 pt high (CLAUDE.md §8)', (v, s) => {
    expect(buttonAppearance(v, s).minHeight).toBeGreaterThanOrEqual(44);
  });

  // "Back" and "Cancel" are text buttons with no side padding; their words alone are narrower
  // than a finger.
  it.each(all)('%s %s is at least 44 pt wide, however short its label', (v, s) => {
    expect(buttonAppearance(v, s).minWidth).toBeGreaterThanOrEqual(44);
  });

  it('primary matches DESIGN.md: 54 high, accent fill, white text, radius 18', () => {
    expect(buttonAppearance('primary')).toMatchObject({
      minHeight: 54,
      background: 'accent',
      textColour: 'onAccent',
      radius: radii.primaryButton,
    });
  });

  it('secondary is an accent outline 1.5–2 thick and 46–48 high', () => {
    for (const s of sizes) {
      const a = buttonAppearance('secondary', s);
      expect(a.background).toBeNull();
      expect(a.border).toBe('accent');
      expect(a.borderWidth).toBeGreaterThanOrEqual(1.5);
      expect(a.borderWidth).toBeLessThanOrEqual(2);
      expect(a.minHeight).toBeGreaterThanOrEqual(46);
      expect(a.minHeight).toBeLessThanOrEqual(48);
    }
  });

  it('text button is muted and exactly a touch target high', () => {
    expect(buttonAppearance('text')).toMatchObject({ textColour: 'muted', minHeight: 44 });
  });

  it('compact buttons use the small-button radius', () => {
    for (const v of variants) expect(buttonAppearance(v, 'compact').radius).toBe(radii.smallButton);
  });

  it.each(all)('%s %s text meets 4.5:1 on every surface it can sit on', (v, s) => {
    const a = buttonAppearance(v, s);
    for (const surface of surfaces(a.background)) {
      expect(contrast(c[a.textColour], c[surface])).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(all)('%s %s outline (if any) meets 3:1 against the page and cards', (v, s) => {
    const a = buttonAppearance(v, s);
    if (a.border === null) return;
    for (const surface of ['bg', 'card', 'promptBg'] as const) {
      expect(contrast(c[a.border], c[surface])).toBeGreaterThanOrEqual(3);
    }
  });

  it.each(['primary', 'secondary', 'prompt'] as const)(
    'a disabled %s looks different from an enabled one',
    (v) => {
      const on = buttonAppearance(v);
      const off = buttonAppearance(v, 'regular', true);
      expect([off.background, off.border, off.textColour]).not.toEqual([
        on.background,
        on.border,
        on.textColour,
      ]);
    },
  );
});
