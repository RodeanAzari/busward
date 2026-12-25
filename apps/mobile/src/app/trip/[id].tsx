import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useReportMissed } from '../../api/today';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Timeline } from '../../components/Timeline';
import { heroNumeralMaxFontScale } from '../../components/scale';
import { strings } from '../../strings';
import { fill } from '../../strings/format';
import { lightTheme as theme } from '../../theme/tokens';
import { missedErrorMessage } from '../../today/messages';
import {
  BusStatus,
  ErrorText,
  Note,
  PositionWalk,
  WeatherNote,
  useConfirmSkip,
  useStopName,
} from '../../today/parts';
import { earlierBusText, reliabilityCard } from '../../today/reliability';
import { missedRoute } from '../../today/routes';
import { formatClock } from '../../today/time';
import { tripTimeline } from '../../today/trip';
import { goBackToToday, tripHeader, TripScreenFrame } from '../../today/TripScreenFrame';
import { useCommute } from '../../today/useCommute';
import { backupText } from '../../today/view-model';

const s = strings.today;

/**
 * Trip detail (07) without "Where's my bus?", coffee stop or "Start trip". At launch the main action is "I missed it". Also the (undesigned) return trip.
 */
export default function Trip() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { screen, view, refetch } = useCommute(id);
  const stopName = useStopName();
  const missed = useReportMissed();
  const [error, setError] = useState<string>();
  const skip = useConfirmSkip(goBackToToday, setError);

  if (view === null) {
    return (
      <TripScreenFrame header={null}>
        {screen.kind === 'loading' ? (
          <Note>{s.loading}</Note>
        ) : screen.kind === 'error' ? (
          <>
            <ErrorText>{screen.offline ? s.error.offline : s.error.other}</ErrorText>
            <Button label={s.error.retry} onPress={refetch} />
          </>
        ) : (
          <Note>{s.trip.missing}</Note>
        )}
      </TripScreenFrame>
    );
  }

  const bus = view.bus;
  const lately = reliabilityCard(view);
  const earlier = earlierBusText(view);
  const asOf = screen.kind === 'ready' ? screen.asOf : null;
  const pending = missed.isPending || skip.pending;
  const reportMissed = () => {
    setError(undefined);
    missed.mutate(view.id, {
      onSuccess: () => {
        router.replace(missedRoute(view.id));
      },
      onError: (e) => {
        setError(missedErrorMessage(e));
      },
    });
  };

  return (
    <TripScreenFrame
      header={tripHeader(view)}
      actions={
        <>
          {error !== undefined && <ErrorText>{error}</ErrorText>}
          {view.canReportMissed && (
            <Button
              label={missed.isPending ? s.trip.sending : s.trip.missed}
              variant="prompt"
              accessibilityHint={s.trip.missedHint}
              disabled={pending}
              busy={missed.isPending}
              onPress={reportMissed}
            />
          )}
          {view.canSkip && (
            <Button
              label={s.skip}
              variant="text"
              disabled={pending}
              onPress={() => {
                skip.confirm(view);
              }}
            />
          )}
        </>
      }
    >
      {asOf !== null && (
        <Text accessibilityRole="alert" style={styles.body}>
          {fill(screen.kind === 'ready' && screen.offline ? s.asOf.offline : s.asOf.other, {
            time: asOf,
          })}
        </Text>
      )}

      {bus === null ? (
        <Card>
          <Text style={styles.cardTitle}>
            {view.status === 'skipped'
              ? s.laterSkipped
              : view.kind === 'return'
                ? fill(s.returnNoRoute.title, { label: view.item?.label ?? s.classFallback })
                : view.status === 'no_route'
                  ? fill(s.noRoute.title, { label: view.item?.label ?? s.classFallback })
                  : fill(s.expired.title, { label: view.item?.label ?? s.classFallback })}
          </Text>
          {view.status === 'no_route' && <Text style={styles.body}>{s.noRoute.body}</Text>}
        </Card>
      ) : (
        <>
          <View
            accessible
            accessibilityLabel={`${s.trip.leaveAt} ${formatClock(bus.leaveAt)}`}
            style={styles.leaveRow}
          >
            <Text style={styles.leaveLabel}>{s.trip.leaveAt}</Text>
            <Text
              style={styles.leaveTime}
              maxFontSizeMultiplier={heroNumeralMaxFontScale}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.5}
            >
              {formatClock(bus.leaveAt)}
            </Text>
          </View>
          <BusStatus live={bus.live} />
          <PositionWalk minutes={view.positionWalkMin} />
          <WeatherNote weather={view.weather} />
          <Card>
            <Timeline items={tripTimeline(view, bus, stopName)} />
          </Card>
          {earlier !== null && (
            <Card>
              <Text style={styles.cardTitle}>{strings.reliability.earlierTitle}</Text>
              <Text style={styles.body}>{earlier}</Text>
            </Card>
          )}
          {lately !== null && (
            <Card>
              <View accessible style={styles.lately}>
                <Text style={styles.label}>{strings.reliability.title}</Text>
                <Text style={styles.body}>{lately.text}</Text>
                <Text style={styles.label}>{lately.basis}</Text>
              </View>
            </Card>
          )}
          {view.backup !== null && (
            <Card>
              <Text style={styles.body}>{backupText(view.backup)}</Text>
            </Card>
          )}
          {view.kind === 'return' && (view.laterBuses.length > 0 || view.lastBus !== null) && (
            <Card>
              {view.laterBuses.length > 0 && (
                <Text style={styles.body}>
                  {`${s.trip.laterBuses}: ${view.laterBuses
                    .map((o) => formatClock(o.legs[0]?.depart_at ?? o.leave_at))
                    .join(', ')}`}
                </Text>
              )}
              {view.lastBus !== null && (
                <Text style={styles.body}>
                  {fill(s.lastBus, {
                    time: formatClock(view.lastBus.legs[0]?.depart_at ?? view.lastBus.leave_at),
                  })}
                </Text>
              )}
            </Card>
          )}
        </>
      )}
      {view.kind === 'outbound' && view.walkInsteadMinutes !== null && (
        <Note>{fill(s.walkInstead, { minutes: view.walkInsteadMinutes })}</Note>
      )}
      {screen.kind === 'ready' && screen.today.campus_data === 'stand_in' && (
        <Note>{s.campusStandIn}</Note>
      )}
    </TripScreenFrame>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  leaveRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 10 },
  leaveLabel: { ...theme.type.cardHeadline, color: c.muted },
  leaveTime: { ...theme.type.heroNumeral, color: c.accent },
  cardTitle: { ...theme.type.cardHeadline, color: c.ink },
  body: { ...theme.type.body, color: c.ink },
  lately: { gap: 2 },
  label: { ...theme.type.label, color: c.muted },
});
