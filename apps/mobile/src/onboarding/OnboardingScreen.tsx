import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { lightTheme as theme } from '../theme/tokens';
import { progressBars, stepLabel, type StepNumber } from './steps';

type Props = {
  /** Steps 1–4 show the DESIGN.md step header; Welcome has none. */
  step?: StepNumber;
  title: string;
  subtitle?: string;
  children?: ReactNode;
  /** Buttons at the foot of the screen. */
  footer?: ReactNode;
};

/**
 * The frame of every setup screen: safe areas, the step header (four bars, "Step n of 4", title,
 * one line), the content, and the buttons. Everything scrolls, and the buttons sit at the bottom
 * when there is room, so the largest text sizes never clip a control.
 */
export function OnboardingScreen({ step, title, subtitle, children, footer }: Props) {
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {step !== undefined && (
          <>
            <View
              style={styles.bars}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              {progressBars(step).map((filled, i) => (
                <View key={i} style={[styles.bar, filled && styles.barFilled]} />
              ))}
            </View>
            <Text style={styles.step}>{stepLabel(step)}</Text>
          </>
        )}
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        {subtitle !== undefined && <Text style={styles.subtitle}>{subtitle}</Text>}
        {children}
        <View style={styles.spacer} />
        {footer !== undefined && <View style={styles.footer}>{footer}</View>}
      </ScrollView>
    </SafeAreaView>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.bg },
  content: { flexGrow: 1, padding: theme.spacing.screen, gap: theme.spacing.blockGap },
  bars: { flexDirection: 'row', gap: 6 },
  bar: { flex: 1, height: 4, borderRadius: theme.radii.pill, backgroundColor: c.border },
  barFilled: { backgroundColor: c.accent },
  step: { ...theme.type.label, color: c.muted },
  title: { ...theme.type.screenTitle, color: c.ink },
  subtitle: { ...theme.type.body, color: c.muted },
  spacer: { flexGrow: 1 },
  footer: { gap: theme.spacing.blockGap / 2 },
});
