import { Pressable, StyleSheet, View } from 'react-native';
import { lightTheme as theme } from '../theme/tokens';

/**
 * The switch graphic only (48 × 28 track, 22 thumb, from 11-settings). On: accent track, thumb
 * right. Off: `control` track, thumb left, so the thumb position shows the state as well as the
 * colour. It does not animate, so there is no motion to reduce.
 */
export function ToggleTrack({ value }: { value: boolean }) {
  return (
    <View style={[styles.track, value ? styles.trackOn : styles.trackOff]}>
      <View style={styles.thumb} />
    </View>
  );
}

type Props = {
  value: boolean;
  onValueChange: (value: boolean) => void;
  /** Required: a switch on its own has no visible label to read. */
  accessibilityLabel: string;
  disabled?: boolean;
};

/**
 * A standalone switch with a 44 pt touch area. Inside a settings list use `ListRow` with
 * `toggle`, which makes the whole row the switch.
 */
export function Toggle({ value, onValueChange, accessibilityLabel, disabled = false }: Props) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={() => {
        onValueChange(!value);
      }}
      style={styles.hitArea}
    >
      <ToggleTrack value={value} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hitArea: {
    minWidth: theme.spacing.touchTarget,
    minHeight: theme.spacing.touchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  track: { width: 48, height: 28, borderRadius: theme.radii.pill, padding: 3 },
  trackOn: { backgroundColor: theme.colours.accent, alignItems: 'flex-end' },
  trackOff: { backgroundColor: theme.colours.control, alignItems: 'flex-start' },
  thumb: {
    width: 22,
    height: 22,
    borderRadius: theme.radii.pill,
    backgroundColor: theme.colours.card,
  },
});
