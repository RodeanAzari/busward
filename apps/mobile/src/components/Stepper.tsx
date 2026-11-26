import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { strings } from '../strings';
import { lightTheme as theme } from '../theme/tokens';
import { scaledWidth } from './scale';
import {
  canStep,
  clampToBounds,
  minutesShort,
  minutesSpoken,
  stepValue,
  type StepperBounds,
} from './stepper';

type Props = {
  value: number;
  onChange: (value: number) => void;
  bounds: StepperBounds;
  /** What is being set ("Walk to this stop"); the visible label beside the stepper. */
  accessibilityLabel: string;
};

const s = strings.components.stepper;

/**
 * DESIGN.md stepper: − and + buttons (44 × 44) around a value in minutes ("4 min"), as on
 * 02-home-stop. For screen readers the whole control is one adjustable element: swipe up or
 * down (VoiceOver) or use the adjust actions (TalkBack) to change it, and it reads the value
 * in words ("4 minutes").
 */
export function Stepper({ value, onChange, bounds, accessibilityLabel }: Props) {
  const { fontScale } = useWindowDimensions();
  const shown = clampToBounds(value, bounds);
  const step = (direction: 1 | -1) => {
    const next = stepValue(shown, direction, bounds);
    if (next !== shown) onChange(next);
  };
  const canDown = canStep(shown, -1, bounds);
  const canUp = canStep(shown, 1, bounds);

  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{
        min: bounds.min,
        max: bounds.max,
        now: shown,
        text: minutesSpoken(shown),
      }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'increment') step(1);
        if (e.nativeEvent.actionName === 'decrement') step(-1);
      }}
      style={styles.row}
    >
      <StepButton
        glyph="−"
        label={s.decrease}
        enabled={canDown}
        onPress={() => {
          step(-1);
        }}
      />
      <Text style={[styles.value, { minWidth: scaledWidth(62, fontScale) }]}>
        {minutesShort(shown)}
      </Text>
      <StepButton
        glyph="+"
        label={s.increase}
        enabled={canUp}
        onPress={() => {
          step(1);
        }}
      />
    </View>
  );
}

function StepButton(props: {
  glyph: string;
  label: string;
  enabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: !props.enabled }}
      disabled={!props.enabled}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.button,
        !props.enabled && styles.buttonDisabled,
        pressed && styles.pressed,
      ]}
    >
      <Text style={[styles.glyph, !props.enabled && styles.glyphDisabled]}>{props.glyph}</Text>
    </Pressable>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  button: {
    minWidth: theme.spacing.touchTarget,
    minHeight: theme.spacing.touchTarget,
    borderRadius: theme.radii.smallButton,
    borderWidth: theme.borders.card,
    borderColor: c.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonDisabled: { borderColor: c.border },
  pressed: { backgroundColor: c.chipBg },
  glyph: { ...theme.type.cardHeadline, color: c.ink },
  glyphDisabled: { color: c.muted },
  value: { ...theme.type.cardHeadline, color: c.ink, textAlign: 'center' },
});
