import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text } from 'react-native';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Pill } from '../../components/Pill';
import { Timeline } from '../../components/Timeline';
import { strings } from '../../strings';
import { fill } from '../../strings/format';
import { lightTheme as theme } from '../../theme/tokens';
import { BusStatus, ErrorText, Note, useStopName } from '../../today/parts';
import { todayRoute } from '../../today/routes';
import { missedHeadline, tripTimeline } from '../../today/trip';
import { tripHeader, TripScreenFrame } from '../../today/TripScreenFrame';
import { useCommute } from '../../today/useCommute';
import { backupText } from '../../today/view-model';

const s = strings.today;

/**
 * The re-plan after "I missed it" (09). The server has already switched the plan and sent an
 * update; this shows the result. Phase 1: no "Where's the 8:55?" (P2). The design's "Use this
 * plan" is "Back to today" here, since there is nothing to accept: the plan is already in force.
 */
export default function Missed() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { screen, view, live, refetch } = useCommute(id);
  const stopName = useStopName();
  const done = (
    <Button
      label={s.missed.done}
      onPress={() => {
        router.dismissTo(todayRoute);
      }}
    />
  );

  if (view === null) {
    return (
      <TripScreenFrame header={null} actions={done}>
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

  const headline = missedHeadline(view);
  const option = view.option;
  return (
    <TripScreenFrame header={tripHeader(view)} actions={done}>
      <Pill label={s.missed.newPlan} tone="context" />
      <Text style={styles.title} accessibilityRole="header">
        {headline.title}
      </Text>
      {headline.detail !== null && <Text style={styles.detail}>{headline.detail}</Text>}
      {option !== null && (
        <>
          <BusStatus live={live} />
          <Card>
            <Timeline items={tripTimeline(view, option, live, stopName)} />
          </Card>
          {view.backup !== null && (
            <Card>
              <Text style={styles.body}>{backupText(view.backup)}</Text>
            </Card>
          )}
          {view.walkInsteadMinutes !== null && (
            <Note>{fill(s.walkInstead, { minutes: view.walkInsteadMinutes })}</Note>
          )}
        </>
      )}
    </TripScreenFrame>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  title: { ...theme.type.screenTitle, color: c.ink },
  detail: { ...theme.type.body, color: c.muted },
  body: { ...theme.type.body, color: c.ink },
});
