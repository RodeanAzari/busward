import { Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';
import { lightTheme as theme } from '../theme/tokens';
import { buttonAppearance, type ButtonSize, type ButtonVariant } from './button';

type Props = {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  /** Work started by this button is in progress ("Saving…"); read as busy. */
  busy?: boolean;
  /** What happens on press, when the label alone does not say ("Opens the trip"). */
  accessibilityHint?: string;
  /** Layout only (flex, margins). Colours and type come from the variant. */
  style?: StyleProp<ViewStyle>;
};

/** DESIGN.md primary, secondary and text buttons, plus the pink "I missed it" prompt button. */
export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'regular',
  disabled = false,
  busy = false,
  accessibilityHint,
  style,
}: Props) {
  const a = buttonAppearance(variant, size, disabled);
  const c = theme.colours;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      {...(accessibilityHint !== undefined && { accessibilityHint })}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        {
          minHeight: a.minHeight,
          minWidth: a.minWidth,
          borderRadius: a.radius,
          backgroundColor: a.background === null ? 'transparent' : c[a.background],
          borderWidth: a.borderWidth,
          borderColor: a.border === null ? 'transparent' : c[a.border],
        },
        pressed && styles.pressed,
        style,
      ]}
    >
      <Text style={[a.text, styles.text, { color: c[a.textColour] }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // minHeight, not height: large text grows the button instead of clipping.
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.cardPadding,
    paddingVertical: theme.spacing.blockGap / 2,
  },
  pressed: { opacity: 0.85 },
  text: { textAlign: 'center' },
});
