import { useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useStops } from '../api/hooks';
import { useSkipPlan } from '../api/today';
import { Card } from '../components/Card';
import { Pill, StatusPill } from '../components/Pill';
import { joinLabel } from '../components/a11y';
import { useAnnounceChange } from '../components/useA11y';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { lightTheme as theme } from '../theme/tokens';
import { pageAt, type ServiceAlert } from './alerts';
import { departureStatus, type LiveInfo } from './live';
import { skipErrorMessage } from './messages';
import { liveWords, type StopName } from './trip';
import { positionWalkText, routeName, weatherText, type CommuteView } from './view-model';

// Pieces shared by Today, trip detail and the missed-bus screen. Built from src/components and
// the theme tokens only.

const s = strings.today;

/**
 * Live or scheduled for the planned bus, always in words (CLAUDE.md §5.5). A problem that
 * appears while the screen is open (cancelled, stop skipped, transfer missed) is also spoken by
 * the screen reader; delay minutes and the countdown are not, so they never talk over the
 * student.
 */
export function BusStatus({ live }: { live: LiveInfo }) {
  const status = departureStatus(live);
  useAnnounceChange(status === null ? joinLabel([s.busStatus, liveWords(live)]) : null);
  if (status !== null) return <StatusPill status={status} />;
  return <Pill label={liveWords(live)} tone="warn" />;
}

/** Stop names from the cached stop list (the same one onboarding searches). */
export function useStopName(): StopName {
  const { data } = useStops();
  return useMemo(() => {
    const names = new Map(data?.stops.map((st) => [st.stop_id, st.name]));
    return (id: string) => names.get(id);
  }, [data]);
}

/**
 * The student's LTC service alerts as one card that swipes sideways (founder 2026-12-04: a list
 * of cards took pages). "1 of 3" says there are more, in text, not only by the swipe.
 */
export function ServiceAlerts({ alerts }: { alerts: readonly ServiceAlert[] }) {
  const [width, setWidth] = useState(0);
  const [page, setPage] = useState(0);
  const first = alerts[0];
  if (first === undefined) return null;
  if (alerts.length === 1) return <ServiceAlertCard alert={first} />;
  const total = alerts.length;
  const shown = Math.min(page, total - 1);
  return (
    <View
      onLayout={(e) => {
        setWidth(e.nativeEvent.layout.width);
      }}
    >
      <ScrollView
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        accessibilityHint={s.alert.swipeHint}
        onMomentumScrollEnd={(e) => {
          setPage(pageAt(e.nativeEvent.contentOffset.x, width, total));
        }}
      >
        {alerts.map((a, i) => (
          <View key={a.id} style={{ width }}>
            <ServiceAlertCard
              alert={a}
              count={fill(s.alert.count, { n: String(i + 1), total: String(total) })}
            />
          </View>
        ))}
      </ScrollView>
      <Text style={styles.alertCount} importantForAccessibility="no" accessibilityElementsHidden>
        {fill(s.alert.count, { n: String(shown + 1), total: String(total) })}
      </Text>
    </View>
  );
}

/** One LTC service alert on one of the student's routes. Not designed; founders review. */
function ServiceAlertCard({ alert, count }: { alert: ServiceAlert; count?: string }) {
  const routes = alert.route_ids.map(routeName).join(', ');
  return (
    <Card tone="prompt">
      <View accessible accessibilityRole="alert" style={styles.alert}>
        <Text style={styles.alertLabel}>
          {count === undefined ? s.alert.heading : `${s.alert.heading} · ${count}`}
        </Text>
        <Text style={styles.alertTitle}>{alert.header}</Text>
        {alert.description !== '' && <Text style={styles.alertBody}>{alert.description}</Text>}
        <Text style={styles.alertLabel}>{fill(s.alert.from, { routes })}</Text>
      </View>
    </Card>
  );
}

/** A muted note line. */
export function Note({ children }: { children: string }) {
  return <Text style={styles.note}>{children}</Text>;
}

/** "You're about 6 min from your stop", when the server used a position the phone sent. */
export function PositionWalk({ minutes }: { minutes: number | null }) {
  const text = positionWalkText(minutes);
  return text === null ? null : <Note>{text}</Note>;
}

/** Why the leave time is earlier: rain or snow in the forecast (P2-5). */
export function WeatherNote({ weather }: { weather: CommuteView['weather'] }) {
  const text = weatherText(weather);
  return text === null ? null : <Note>{text}</Note>;
}

/** An error line, announced to screen readers. */
export function ErrorText({ children }: { children: string }) {
  return (
    <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>
      {children}
    </Text>
  );
}

/**
 * Skip with a confirmation first (an outbound skip also drops the classes right after it and the
 * trip home, so it is not one stray tap). `onError` gets the message to show.
 */
export function useConfirmSkip(onDone: () => void, onError: (message: string) => void) {
  const skip = useSkipPlan();
  const confirm = (view: CommuteView) => {
    const label = view.item?.label ?? s.classFallback;
    const body =
      view.kind === 'outbound' ? fill(s.skipConfirmOutbound, { label }) : s.skipConfirmReturn;
    Alert.alert(s.skipConfirmTitle, body, [
      { text: s.skipCancel, style: 'cancel' },
      {
        text: s.skipConfirm,
        style: 'destructive',
        onPress: () => {
          skip.mutate(view.id, {
            onSuccess: onDone,
            onError: (error) => {
              onError(skipErrorMessage(error));
            },
          });
        },
      },
    ]);
  };
  return { confirm, pending: skip.isPending };
}

const c = theme.colours;
const styles = StyleSheet.create({
  alert: { gap: 4 },
  alertLabel: { ...theme.type.label, color: c.promptInk },
  alertTitle: { ...theme.type.rowTitle, color: c.promptInk },
  alertBody: { ...theme.type.secondary, color: c.promptInk },
  alertCount: { ...theme.type.secondary, color: c.muted, textAlign: 'center', marginTop: 4 },
  note: { ...theme.type.secondary, color: c.muted },
  error: { ...theme.type.bodyMedium, color: c.warn },
});
