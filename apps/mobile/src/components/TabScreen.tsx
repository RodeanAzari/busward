import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { DemoMarker } from '../demo/ui';
import { SafeAreaView } from 'react-native-safe-area-context';
import { lightTheme as theme } from '../theme/tokens';

type Props = { title: string; children?: ReactNode };

/**
 * The frame of a main tab screen (10-stops, 11-settings, 16-schedule): safe areas above the tab
 * bar, the screen title, then content that scrolls so large text sizes never clip a control.
 */
export function TabScreen({ title, children }: Props) {
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        <DemoMarker />
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

/** A section label above a group ("Timing", "Your data" on 11-settings). */
export function SectionLabel({ children }: { children: string }) {
  return (
    <Text style={styles.section} accessibilityRole="header">
      {children}
    </Text>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.bg },
  content: { padding: theme.spacing.screen, gap: theme.spacing.blockGap },
  title: { ...theme.type.screenTitle, color: c.ink },
  section: { ...theme.type.rowTitle, color: c.muted, marginTop: theme.spacing.blockGap / 2 },
});
