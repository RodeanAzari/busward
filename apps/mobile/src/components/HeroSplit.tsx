import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { lightTheme as theme } from '../theme/tokens';
import { joinLabel } from './a11y';
import { Pill } from './Pill';
import { heroNumeralMaxFontScale, heroStacks } from './scale';

type Props = {
  /** Above the numeral: "Leave in". */
  label: string;
  /** The big numeral: "12". */
  value: string;
  /** Under the numeral: "min". */
  unit: string;
  /** Pink context tag: "Calculus · 9:30". */
  tag?: string;
  /** "Route 2 at 8:40". */
  headline: string;
  /** One muted line of detail. */
  detail?: string;
  /** One emphasised line under the detail ("Backup: 8:55, still 10 min early"). */
  note?: string;
};

/**
 * DESIGN.md hero split: a 128-wide accent block with label, numeral and unit, beside a white
 * card with a tag, headline and detail. At large text sizes the two stack. Read as one sentence
 * by screen readers, in visual order.
 */
export function HeroSplit({ label, value, unit, tag, headline, detail, note }: Props) {
  const { fontScale } = useWindowDimensions();
  const stacked = heroStacks(fontScale);
  return (
    <View
      accessible
      accessibilityLabel={joinLabel([`${label} ${value} ${unit}`, tag, headline, detail, note])}
      style={[styles.row, stacked && styles.stacked]}
    >
      <View style={[styles.block, !stacked && styles.blockBeside]}>
        <Text style={styles.blockLabel}>{label}</Text>
        {/* One line always: "4:45" must not break between the 4 and the 45 (founder 2026-12-04). */}
        <Text
          style={styles.numeral}
          maxFontSizeMultiplier={heroNumeralMaxFontScale}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.5}
        >
          {value}
        </Text>
        <Text style={styles.unit}>{unit}</Text>
      </View>
      <View style={[styles.card, !stacked && styles.cardBeside]}>
        {tag !== undefined && <Pill label={tag} tone="context" />}
        <Text style={styles.headline}>{headline}</Text>
        {detail !== undefined && <Text style={styles.detail}>{detail}</Text>}
        {note !== undefined && <Text style={styles.note}>{note}</Text>}
      </View>
    </View>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: theme.spacing.blockGap },
  stacked: { flexDirection: 'column' },
  block: {
    backgroundColor: c.accent,
    borderRadius: theme.radii.hero,
    paddingVertical: theme.spacing.cardPadding,
    paddingHorizontal: theme.spacing.blockGap,
    alignItems: 'center',
    justifyContent: 'center',
  },
  blockBeside: { width: 128 }, // DESIGN.md: "128-wide accent block"
  blockLabel: { ...theme.type.label, color: c.onAccent, textAlign: 'center' },
  numeral: { ...theme.type.heroNumeral, color: c.onAccent },
  unit: { ...theme.type.cardHeadline, color: c.onAccent },
  card: {
    backgroundColor: c.card,
    borderColor: c.border,
    borderWidth: theme.borders.card,
    borderRadius: theme.radii.hero,
    padding: theme.spacing.cardPadding,
    justifyContent: 'center',
    gap: 6,
  },
  cardBeside: { flex: 1 },
  headline: { ...theme.type.cardHeadline, color: c.ink },
  detail: { ...theme.type.secondary, color: c.muted },
  note: { ...theme.type.label, color: c.ink },
});
