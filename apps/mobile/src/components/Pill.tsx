import { StyleSheet, Text, View } from 'react-native';
import { lightTheme as theme } from '../theme/tokens';
import { pillAppearance, statusPillContent, type DepartureStatus, type PillTone } from './pill';

type Props = { label: string; tone?: PillTone };

/** DESIGN.md pill / tag. Always carries words; the tone only reinforces them. */
export function Pill({ label, tone = 'neutral' }: Props) {
  const a = pillAppearance(tone);
  const c = theme.colours;
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={label}
      style={[
        styles.pill,
        {
          backgroundColor: a.background === null ? 'transparent' : c[a.background],
          borderColor: a.border === null ? 'transparent' : c[a.border],
        },
      ]}
    >
      <Text style={[theme.type.label, { color: c[a.textColour] }]}>{label}</Text>
    </View>
  );
}

/** Live or scheduled, on time, late or early, always in words (CLAUDE.md §5.5). */
export function StatusPill({ status }: { status: DepartureStatus }) {
  const { text, tone } = statusPillContent(status);
  return <Pill label={text} tone={tone} />;
}

// Padding is from the reference screens (4 × 10); the pill is fully round.
const styles = StyleSheet.create({
  pill: {
    alignSelf: 'flex-start',
    borderRadius: theme.radii.pill,
    borderWidth: theme.borders.selected,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
});
