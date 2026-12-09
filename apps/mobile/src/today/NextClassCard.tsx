import type { TodayResponse } from '@bustle/shared';
import { StyleSheet, Text, View } from 'react-native';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { HeroSplit } from '../components/HeroSplit';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { lightTheme as theme } from '../theme/tokens';
import type { NextTripView } from './next-class';
import { BusStatus, ErrorText, Note, useStopName } from './parts';
import { formatClock, formatSecsOfDay } from './time';
import { useNextClass } from './useNextClass';
import { backupText, leaveCountdown, routeName } from './view-model';

const s = strings.today.nextClass;
const t = strings.today;

/**
 * "Next class from here" (founder decision 2026-12-08): before a later class of a campus block,
 * the bus to it from where the student is, or an "I'm not on campus" button. Renders nothing
 * outside the window before that class, for the first class of a block, near the building, and
 * in demo mode.
 */
export function NextClassCard(props: { today: TodayResponse; now: number; active: boolean }) {
  const next = useNextClass(props.today, props.now, props.active);
  const stopName = useStopName();
  const { item, state } = next;
  if (item === null || state.kind === 'there') return null;
  const label = item.label;
  const time = formatSecsOfDay(item.start_secs);

  const askLocation = next.canAskLocation && (
    <>
      <Button
        label={s.useLocation}
        variant="secondary"
        accessibilityHint={s.useLocationHint}
        onPress={next.useLocation}
      />
      <Note>{s.privacy}</Note>
    </>
  );

  if (state.kind !== 'trip') {
    const finding = state.kind === 'finding';
    return (
      <View style={styles.section}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          {s.sectionTitle}
        </Text>
        <Card>
          <Text style={styles.body}>{fill(s.intro, { label, time })}</Text>
        </Card>
        <Button
          label={s.notOnCampus}
          accessibilityHint={s.notOnCampusHint}
          disabled={finding}
          busy={finding}
          onPress={next.notOnCampus}
        />
        {finding && <Note>{s.finding}</Note>}
        {state.kind === 'error' && <ErrorText>{s.error}</ErrorText>}
      </View>
    );
  }

  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle} accessibilityRole="header">
        {s.sectionTitle}
      </Text>
      <Trip view={state.view} now={props.now} stopName={stopName} label={label} time={time} />
      {state.view.from === 'home' && askLocation}
    </View>
  );
}

function Trip(props: {
  view: NextTripView;
  now: number;
  stopName: (id: string) => string | undefined;
  label: string;
  time: string;
}) {
  const { view, label, time } = props;
  const bus = view.bus;
  const first = bus?.option.legs[0];
  const from = view.from === 'home' ? s.fromHome : s.fromNearby;
  const walk = view.walkMinutes;

  if (bus === null || first === undefined) {
    return (
      <Card>
        <View accessible>
          <Text style={styles.cardTitle}>{fill(s.noBus, { label })}</Text>
          {walk !== null && <Text style={styles.body}>{fill(s.walk, { minutes: walk })}</Text>}
          <Text style={styles.body}>{from}</Text>
        </View>
      </Card>
    );
  }

  const countdown = leaveCountdown(bus.leaveAt, props.now);
  const stop = props.stopName(first.from_stop_id) ?? t.trip.unknownStop;
  const note =
    view.minutesLate > 0
      ? fill(s.late, { minutes: view.minutesLate })
      : view.backup !== null
        ? backupText(view.backup)
        : undefined;
  return (
    <>
      <View style={styles.statusRow}>
        <Text style={styles.statusLabel}>{t.busStatus}</Text>
        <BusStatus live={bus.live} />
      </View>
      <HeroSplit
        label={countdown.label}
        value={countdown.value}
        unit={countdown.unit}
        tag={fill(s.tag, { label, time })}
        headline={fill(t.headline, {
          route: routeName(first.route_id),
          time: formatClock(bus.departsAt),
        })}
        detail={fill(t.heroDetail, { stop, time: formatClock(bus.doorArrivalAt) })}
        {...(note !== undefined && { note })}
      />
      {view.minutesLate > 0 && view.backup !== null && <Note>{backupText(view.backup)}</Note>}
      {walk !== null && <Note>{fill(t.walkInstead, { minutes: walk })}</Note>}
      <Note>{from}</Note>
    </>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  section: { gap: 8 },
  sectionTitle: { ...theme.type.label, color: c.muted },
  statusRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  statusLabel: { ...theme.type.label, color: c.muted },
  cardTitle: { ...theme.type.cardHeadline, color: c.ink },
  body: { ...theme.type.body, color: c.ink },
});
