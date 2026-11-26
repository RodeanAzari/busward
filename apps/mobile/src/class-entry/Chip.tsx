import { Pressable, StyleSheet, Text } from 'react-native';
import { lightTheme as theme } from '../theme/tokens';

// A choice chip (DESIGN.md "Segmented control, chips": selected = accent fill, white text).
// Local to class entry: src/components has no chip yet. Unselected chips have a `control`
// border so they read as controls; selection is also given to screen readers as state, and
// the fill change comes with a border change, so it does not rely on colour alone.

type Props = {
  label: string;
  /** Read instead of `label` ("Monday" for "Mon"). */
  accessibilityLabel: string;
  selected: boolean;
  onPress: () => void;
  /** checkbox for a multi-select (days), radio for one-of (am/pm). */
  role: 'checkbox' | 'radio';
  disabled?: boolean;
};

export function Chip({
  label,
  accessibilityLabel,
  selected,
  onPress,
  role,
  disabled = false,
}: Props) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        selected ? styles.selected : styles.unselected,
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      <Text style={[styles.text, selected ? styles.textSelected : styles.textUnselected]}>
        {label}
      </Text>
    </Pressable>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  chip: {
    minWidth: theme.spacing.touchTarget,
    minHeight: theme.spacing.touchTarget,
    paddingHorizontal: 12,
    borderRadius: theme.radii.pill,
    borderWidth: theme.borders.selected,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selected: { backgroundColor: c.accent, borderColor: c.accent },
  unselected: { backgroundColor: c.card, borderColor: c.control },
  disabled: { borderColor: c.border },
  pressed: { opacity: 0.85 },
  text: theme.type.rowTitle,
  textSelected: { color: c.onAccent },
  textUnselected: { color: c.ink },
});
