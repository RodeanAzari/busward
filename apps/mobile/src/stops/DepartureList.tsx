import { StyleSheet, Text, View } from 'react-native';
import { useAlerts, useDepartures } from '../api/daily-hooks';
import { ApiClientError } from '../api/errors';
import { formatClock } from '../class-entry/clock';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { Pill } from '../components/Pill';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { lightTheme as theme } from '../theme/tokens';
import {
  departureInstant,
  departureLabel,
  latelyNote,
  realtimeNote,
  routeName,
  routesOf,
  torontoSecondsOfDay,
  type Departure,
} from './departures';

const s = strings.stops;
/** Rows shown; the next hour or so at a busy stop. */
const SHOWN = 6;

/**
 * Next departures at one stop, each labelled live or scheduled in words (CLAUDE.md §5.5), then
 * LTC service alerts for the routes that serve it (§2.4 item 7). "Where's my bus?" and
 * "Report a full bus" on 10-stops are left out.
 */
export function DepartureList({ stopId }: { stopId: string }) {
  const departures = useDepartures(stopId);
  const list = departures.data?.departures.slice(0, SHOWN) ?? [];
  const routes = routesOf(departures.data?.departures ?? []);
  const alerts = useAlerts(routes);
  const note = departures.data === undefined ? null : realtimeNote(departures.data.realtime);

  return (
    <View style={styles.wrap}>
      <Text style={styles.heading} accessibilityRole="header">
        {s.nextBuses}
      </Text>
      {departures.isPending && <Text style={styles.note}>{s.departuresLoading}</Text>}
      {departures.isError && departures.data === undefined && (
        <>
          <Text style={styles.error} accessibilityLiveRegion="polite">
            {s.departuresFailed}
          </Text>
          <Button label={s.retry} variant="secondary" onPress={() => void departures.refetch()} />
        </>
      )}
      {note !== null && <Text style={styles.note}>{note}</Text>}
      {departures.data !== undefined && list.length === 0 && (
        <Text style={styles.note}>{s.noDepartures}</Text>
      )}
      {list.map((d) => (
        <DepartureRow key={`${d.trip_id}|${d.service_date}`} departure={d} />
      ))}

      {alerts.data?.alerts.map((a) => (
        <Card key={a.id} tone="prompt">
          <View accessible>
            <Text style={styles.alertTitle}>{s.alertTitle}</Text>
            <Text style={styles.alertBody}>{a.header}</Text>
            {a.description !== '' && <Text style={styles.alertBody}>{a.description}</Text>}
          </View>
        </Card>
      ))}
      {alerts.data !== undefined && alerts.data.alerts.length === 0 && (
        <Text style={styles.note}>{s.noAlerts}</Text>
      )}
      {alerts.isError && (
        <Text style={styles.note}>
          {alerts.error instanceof ApiClientError && alerts.error.code === 'alerts_unavailable'
            ? s.alertsUnavailable
            : s.alertsFailed}
        </Text>
      )}
    </View>
  );
}

function DepartureRow({ departure: d }: { departure: Departure }) {
  const status = departureLabel(d);
  const time = formatClock(torontoSecondsOfDay(departureInstant(d)));
  const route = routeName(d);
  const lately = latelyNote(d);
  const words =
    d.headsign === null
      ? fill(s.departureA11yNoHeadsign, { route, time, status: status.text })
      : fill(s.departureA11y, { route, headsign: d.headsign, time, status: status.text });
  const label = lately === null ? words : `${words}, ${lately}`;
  return (
    <Card style={styles.row}>
      <View accessible accessibilityLabel={label} style={styles.rowInner}>
        <Pill label={route} tone="selected" />
        <View style={styles.rowText}>
          <Text style={styles.time}>{time}</Text>
          {d.headsign !== null && <Text style={styles.note}>{d.headsign}</Text>}
          <Pill label={status.text} tone={status.tone} />
          {lately !== null && <Text style={styles.note}>{lately}</Text>}
        </View>
      </View>
    </Card>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  wrap: { gap: theme.spacing.blockGap },
  heading: { ...theme.type.rowTitle, color: c.muted },
  note: { ...theme.type.secondary, color: c.muted },
  error: { ...theme.type.body, color: c.warn },
  row: { paddingVertical: theme.spacing.blockGap },
  rowInner: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.blockGap },
  rowText: { flex: 1, gap: 4 },
  time: { ...theme.type.cardHeadline, color: c.ink },
  alertTitle: { ...theme.type.label, color: c.promptInk },
  alertBody: { ...theme.type.body, color: c.promptInk },
});
