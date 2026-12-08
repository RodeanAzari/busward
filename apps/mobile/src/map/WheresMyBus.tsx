import { router, useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { joinLabel } from '../components/a11y';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { HeroSplit } from '../components/HeroSplit';
import { Pill } from '../components/Pill';
import { strings } from '../strings';
import { lightTheme as theme, type Colours } from '../theme/tokens';
import { useStopName } from '../today/parts';
import { useNow, useScreenActive } from '../today/useActive';
import { usePlanVehicle } from './usePlanVehicle';
import { wheresMyBusView, type StopMark } from './wheres-my-bus';

const s = strings.wheresMyBus;
const c = theme.colours;

/**
 * "Where's my bus" (08; Phase 2, development builds only): how far the student's bus is from
 * their stop and when it leaves it, refreshed every 30 s while on screen (usePlanVehicle).
 * Reached from the Map tab's bus card. The "Riders reported" card is a later feature (P2 crowd
 * reports) and is not shown.
 */
export function WheresMyBus() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const active = useScreenActive();
  const vehicle = usePlanVehicle(id, active);
  const now = useNow(active, 10_000);
  const stopName = useStopName();
  const view = wheresMyBusView(vehicle.data, vehicle.dataUpdatedAt, now, stopName);

  const back = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/map');
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <Button label={s.back} variant="text" onPress={back} style={styles.back} />
        {view === null ? (
          <View accessibilityLiveRegion="polite" style={styles.gap}>
            {vehicle.isError ? (
              <>
                <Text style={styles.note}>{s.error}</Text>
                <Button
                  label={s.retry}
                  variant="secondary"
                  onPress={() => void vehicle.refetch()}
                />
              </>
            ) : (
              <Text style={styles.note}>{vehicle.data === undefined ? s.loading : s.noTrip}</Text>
            )}
          </View>
        ) : (
          <>
            <Text style={styles.title} accessibilityRole="header">
              {view.title}
            </Text>
            <View accessibilityLiveRegion="polite">
              {view.minutes !== null ? (
                <HeroSplit
                  label={s.heroLabel}
                  value={String(view.minutes)}
                  unit={s.heroUnit}
                  tag={view.tag}
                  headline={view.headline}
                  {...(view.detail !== null && { detail: view.detail })}
                />
              ) : (
                <Card>
                  <View accessible accessibilityLabel={joinLabel([view.tag, view.headline])}>
                    <Pill label={view.tag} tone="context" />
                    <Text style={styles.headline}>{view.headline}</Text>
                  </View>
                </Card>
              )}
            </View>
            <Card>
              <View accessibilityRole="list" accessibilityLabel={s.stopsLabel} style={styles.gap}>
                {view.rows.map((row) => (
                  <View
                    key={row.key}
                    accessible
                    accessibilityLabel={joinLabel([row.title, row.detail])}
                    style={styles.row}
                  >
                    <View style={[styles.dot, dotStyle(row.mark)]} />
                    <View style={styles.rowText}>
                      <Text style={[styles.rowTitle, behind(row.mark) && styles.rowTitleBehind]}>
                        {row.title}
                      </Text>
                      {row.detail !== null && <Text style={styles.rowDetail}>{row.detail}</Text>}
                    </View>
                  </View>
                ))}
              </View>
            </Card>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const DOT = 16;

/** Passed and skipped stops are muted, as 08 shows the stop already passed. */
const behind = (mark: StopMark) => mark === 'passed' || mark === 'skipped';

/**
 * 08's dots: passed stops a pale fill, the bus pink with a dark ring, your stop filled, the rest
 * hollow (skipped ones in grey). The row's words say the same.
 */
function dotStyle(mark: StopMark) {
  const look: Record<StopMark, { fill: keyof Colours | null; ring: keyof Colours }> = {
    passed: { fill: 'border', ring: 'border' },
    bus: { fill: 'tagBg', ring: 'tagInk' },
    between: { fill: null, ring: 'accent' },
    skipped: { fill: null, ring: 'control' },
    mine: { fill: 'accent', ring: 'accent' },
    off: { fill: null, ring: 'accent' },
  };
  const l = look[mark];
  return {
    backgroundColor: l.fill === null ? c.card : c[l.fill],
    borderColor: c[l.ring],
  };
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.bg },
  content: { padding: theme.spacing.screen, gap: theme.spacing.blockGap },
  back: { alignSelf: 'flex-start', paddingHorizontal: 0 },
  gap: { gap: theme.spacing.blockGap },
  title: { ...theme.type.screenTitle, color: c.ink },
  note: { ...theme.type.body, color: c.ink },
  headline: { ...theme.type.cardHeadline, color: c.ink, marginTop: 6 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: theme.spacing.blockGap },
  dot: {
    width: DOT,
    height: DOT,
    marginTop: 2,
    borderRadius: theme.radii.pill,
    borderWidth: theme.borders.selected,
  },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { ...theme.type.rowTitle, color: c.ink },
  rowTitleBehind: { color: c.muted },
  rowDetail: { ...theme.type.secondary, color: c.muted },
});
