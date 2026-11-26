import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { lightTheme as theme } from '../theme/tokens';

type Props = { title: string; body: string; children?: ReactNode };

// Stand-in for screens not built yet. Scrolls so large text sizes never clip.
export function PlaceholderScreen({ title, body, children }: Props) {
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        <Text style={styles.body}>{body}</Text>
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colours.bg },
  content: { padding: theme.spacing.screen, gap: theme.spacing.blockGap },
  title: { ...theme.type.screenTitle, color: theme.colours.ink },
  body: { ...theme.type.body, color: theme.colours.muted },
});
