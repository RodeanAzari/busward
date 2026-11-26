import { borders, radii, spacing, type Colours } from '../theme/tokens';
import { joinLabel } from './a11y';

// DESIGN.md: inputs are white (`card`) with a `control` border. Two variants, as first built:
// - `default` (class entry): 1 px border and small-button radius; accent 2 px when focused.
// - `search` (02-home-stop search box): always 2 px, card radius, 50 high; no focus change.
// An error always wins: `warn` at 2 px, and the words are read with the label, so the state
// never relies on colour alone. Heights are minimums so large text grows the field.

export type TextFieldVariant = 'default' | 'search';

type ColourName = keyof Colours;

export type TextFieldAppearance = {
  readonly border: ColourName;
  readonly borderWidth: number;
  readonly radius: number;
  readonly minHeight: number;
  readonly paddingVertical: number;
};

export function textFieldAppearance(
  variant: TextFieldVariant,
  state: { focused: boolean; invalid: boolean },
): TextFieldAppearance {
  const shape =
    variant === 'search'
      ? { radius: radii.card, minHeight: 50, paddingVertical: spacing.blockGap / 2 }
      : { radius: radii.smallButton, minHeight: spacing.touchTarget, paddingVertical: 10 };
  if (state.invalid) return { ...shape, border: 'warn', borderWidth: borders.selected };
  if (variant === 'search') return { ...shape, border: 'control', borderWidth: borders.selected };
  if (state.focused) return { ...shape, border: 'accent', borderWidth: borders.selected };
  return { ...shape, border: 'control', borderWidth: borders.card };
}

/**
 * What a screen reader hears on the input: the label and any error as one label, the hint as
 * the hint. The visible label and the text under the field are hidden from readers, so nothing
 * is read twice.
 */
export function textFieldAccessibility(field: {
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
}): { accessibilityLabel: string; accessibilityHint?: string } {
  const accessibilityLabel = joinLabel([field.label, field.error]);
  return field.hint === undefined
    ? { accessibilityLabel }
    : { accessibilityLabel, accessibilityHint: field.hint };
}
