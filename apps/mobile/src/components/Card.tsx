import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { lightTheme as theme } from '../theme/tokens';

type Props = {
  children: ReactNode;
  /** `prompt` is the pink card for service alerts and prompts (DESIGN.md "Prompt card"). */
  tone?: 'default' | 'prompt';
  /** Layout only (flex, margins, padding: 0 for a list group). */
  style?: StyleProp<ViewStyle>;
};

/** DESIGN.md card: white, 1 px border, radius 16. */
export function Card({ children, tone = 'default', style }: Props) {
  return <View style={[styles.card, tone === 'prompt' && styles.prompt, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.colours.card,
    borderColor: theme.colours.border,
    borderWidth: theme.borders.card,
    borderRadius: theme.radii.card,
    padding: theme.spacing.cardPadding,
    gap: theme.spacing.blockGap,
  },
  prompt: { backgroundColor: theme.colours.promptBg, borderColor: theme.colours.promptBg },
});
