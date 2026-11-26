import { describe, expect, it } from 'vitest';
import { contrast } from '../theme/contrast';
import { borders, lightColours as c, radii, spacing } from '../theme/tokens';
import { textFieldAccessibility, textFieldAppearance, type TextFieldVariant } from './text-field';

const variants: TextFieldVariant[] = ['default', 'search'];
const states = [false, true].flatMap((focused) =>
  [false, true].map((invalid) => ({ focused, invalid })),
);

describe('textFieldAppearance', () => {
  it('meets the 44 pt touch target in every variant and state (CLAUDE.md §8)', () => {
    for (const v of variants)
      for (const s of states)
        expect(textFieldAppearance(v, s).minHeight).toBeGreaterThanOrEqual(spacing.touchTarget);
  });

  it('default: control 1 px at rest, accent 2 px when focused', () => {
    expect(textFieldAppearance('default', { focused: false, invalid: false })).toMatchObject({
      border: 'control',
      borderWidth: borders.card,
      radius: radii.smallButton,
    });
    expect(textFieldAppearance('default', { focused: true, invalid: false })).toMatchObject({
      border: 'accent',
      borderWidth: borders.selected,
    });
  });

  it('search keeps the 2 px control border of 02-home-stop, focused or not', () => {
    for (const focused of [false, true])
      expect(textFieldAppearance('search', { focused, invalid: false })).toEqual({
        border: 'control',
        borderWidth: borders.selected,
        radius: radii.card,
        minHeight: 50,
        paddingVertical: spacing.blockGap / 2,
      });
  });

  it('an error wins over focus in every variant, with a border change as well as colour', () => {
    for (const v of variants)
      for (const focused of [false, true]) {
        const a = textFieldAppearance(v, { focused, invalid: true });
        expect(a.border).toBe('warn');
        expect(a.borderWidth).toBe(borders.selected);
      }
  });

  it('every border colour is visible against the card fill (≥ 3:1, WCAG 1.4.11)', () => {
    for (const v of variants)
      for (const s of states)
        expect(contrast(c[textFieldAppearance(v, s).border], c.card)).toBeGreaterThanOrEqual(3);
  });
});

describe('textFieldAccessibility', () => {
  it('reads the label alone when there is no error or hint', () => {
    expect(textFieldAccessibility({ label: 'Course code' })).toEqual({
      accessibilityLabel: 'Course code',
    });
  });

  it('reads the error with the label, so it is heard on focus', () => {
    expect(
      textFieldAccessibility({ label: 'Building', error: 'Enter a building code', hint: 'e.g.' }),
    ).toEqual({ accessibilityLabel: 'Building, Enter a building code', accessibilityHint: 'e.g.' });
  });

  it('drops a blank error rather than reading an empty part', () => {
    expect(textFieldAccessibility({ label: 'Room', error: '  ' }).accessibilityLabel).toBe('Room');
  });
});
