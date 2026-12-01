import { borders, radii, spacing, type, type Colours, type TextStyleToken } from '../theme/tokens';

// DESIGN.md "Components": primary (full width, 54 high, accent fill), secondary (accent outline,
// 46–48 high), text (muted, 44 high). `prompt` is the pink "I missed it" button on 07-trip
// (colour table: promptBg is for "I missed it"). `compact` is the 46-high pair on 06-today
// ("See trip" / "Skip today"). Heights are minimums so large text grows the button, never clips.

export type ButtonVariant = 'primary' | 'secondary' | 'text' | 'prompt';
export type ButtonSize = 'regular' | 'compact';

type ColourName = keyof Colours;

export type ButtonAppearance = {
  /** null means transparent: the button shows whatever surface it sits on. */
  readonly background: ColourName | null;
  readonly border: ColourName | null;
  readonly borderWidth: number;
  readonly textColour: ColourName;
  readonly text: TextStyleToken;
  readonly radius: number;
  readonly minHeight: number;
  /** A short text button ("Back") with no side padding is still a full touch target wide. */
  readonly minWidth: number;
};

const heights = {
  primary: { regular: 54, compact: 46 },
  secondary: { regular: 48, compact: 46 },
  prompt: { regular: 48, compact: 46 },
  text: { regular: spacing.touchTarget, compact: spacing.touchTarget },
} as const;

export function buttonAppearance(
  variant: ButtonVariant,
  size: ButtonSize = 'regular',
  disabled = false,
): ButtonAppearance {
  const minHeight = heights[variant][size];
  const radius =
    size === 'regular' && (variant === 'primary' || variant === 'prompt')
      ? radii.primaryButton
      : radii.smallButton;
  const base = { minHeight, minWidth: spacing.touchTarget, radius, text: type.rowTitle };

  switch (variant) {
    case 'primary':
    case 'prompt': {
      const [background, textColour]: [ColourName, ColourName] = disabled
        ? ['chipBg', 'muted']
        : variant === 'primary'
          ? ['accent', 'onAccent']
          : ['promptBg', 'promptInk'];
      return { ...base, background, textColour, border: null, borderWidth: 0 };
    }
    case 'secondary':
      return {
        ...base,
        background: null,
        border: disabled ? 'border' : 'accent',
        borderWidth: borders.selected,
        textColour: disabled ? 'muted' : 'ink',
      };
    case 'text':
      return {
        ...base,
        text: type.bodyMedium,
        background: null,
        border: null,
        borderWidth: 0,
        textColour: 'muted',
      };
  }
}
