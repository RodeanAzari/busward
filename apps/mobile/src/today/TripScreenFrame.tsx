import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '../components/Button';
import { DemoMarker } from '../demo/ui';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { lightTheme as theme } from '../theme/tokens';
import { todayRoute } from './routes';
import { formatSecsOfDay } from './time';
import type { CommuteView } from './view-model';

const s = strings.today;

export function goBackToToday(): void {
  if (router.canGoBack()) router.back();
  else router.replace(todayRoute);
}

/** "Calculus · NS 145 · 9:30" or "Trip home after Calculus" (07 and 09 header line). */
export function tripHeader(view: CommuteView): string {
  const label = view.item?.label ?? s.classFallback;
  if (view.kind === 'return') return fill(s.trip.headerReturn, { label });
  if (view.item === null) return label;
  const building = [view.item.building_code, view.item.room].filter((p) => p !== null).join(' ');
  return fill(s.trip.header, {
    label,
    building,
    time: formatSecsOfDay(view.item.start_secs),
  });
}

/**
 * Back button, header line, content, then the actions. The actions scroll with the content
 * rather than being pinned, so at the largest text sizes they never cover it.
 */
export function TripScreenFrame(props: {
  header: string | null;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.headerRow}>
          <Button label={s.trip.back} variant="text" onPress={goBackToToday} style={styles.back} />
          <DemoMarker />
          {props.header !== null && (
            <Text style={styles.header} accessibilityRole="header">
              {props.header}
            </Text>
          )}
        </View>
        {props.children}
        {props.actions !== undefined && <View style={styles.actions}>{props.actions}</View>}
      </ScrollView>
    </SafeAreaView>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.bg },
  content: { padding: theme.spacing.screen, gap: theme.spacing.blockGap },
  headerRow: { gap: 4 },
  back: { alignSelf: 'flex-start', paddingHorizontal: 0 },
  header: { ...theme.type.bodyMedium, color: c.muted },
  actions: { gap: 8, marginTop: theme.spacing.blockGap },
});
