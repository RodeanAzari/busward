import type { ScheduleItem, SettingsResponse, TodayResponse } from '@bustle/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useScheduleItems, useSettings } from '../../api/hooks';
import { useAlerts, useDepartures, useToday } from '../../api/today';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { HeroSplit } from '../../components/HeroSplit';
import { ListGroup, ListRow } from '../../components/ListRow';
import { Pill } from '../../components/Pill';
import { formatDate } from '../../class-entry/dates';
import { strings } from '../../strings';
import { fill } from '../../strings/format';
import { lightTheme as theme } from '../../theme/tokens';
import { alertsForRoutes, routesToWatch } from '../../today/alerts';
import { liveInfoFor, SCHEDULED, type LiveInfo } from '../../today/live';
import {
  BusStatus,
  ErrorText,
  Note,
  ServiceAlertCard,
  useConfirmSkip,
  useStopName,
} from '../../today/parts';
import { tripRoute } from '../../today/routes';
import { todayScreenState } from '../../today/screen-state';
import { formatClock, formatDayHeading, formatSecsOfDay } from '../../today/time';
import { departShown, leaveAtShown, type StopName } from '../../today/trip';
import { useNow, useRefetchOnActive, useScreenActive } from '../../today/useActive';
import {
  backupText,
  leaveCountdown,
  routeName,
  splitToday,
  type CommuteView,
} from '../../today/view-model';

const s = strings.today;

/** Today (06), Phase 1 parts only: no "Where to?", coffee card, ad banner or Map tab. */
export default function Today() {
  const active = useScreenActive();
  const today = useToday(active);
  useRefetchOnActive(active, today.refetch);
  const now = useNow(active);
  const screen = todayScreenState({
    data: today.data,
    error: today.error,
    dataUpdatedAt: today.dataUpdatedAt,
    now,
  });

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={today.isRefetching}
            onRefresh={() => {
              void today.refetch();
            }}
          />
        }
      >
        {screen.kind === 'ready' ? (
          <TodayContent
            today={screen.today}
            asOf={screen.asOf}
            offline={screen.offline}
            now={now}
            active={active}
          />
        ) : (
          <>
            <Text style={styles.title} accessibilityRole="header">
              {s.title}
            </Text>
            {screen.kind === 'loading' ? (
              <Note>{s.loading}</Note>
            ) : (
              <>
                <ErrorText>{screen.offline ? s.error.offline : s.error.other}</ErrorText>
                <Button
                  label={s.error.retry}
                  onPress={() => {
                    void today.refetch();
                  }}
                />
              </>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function TodayContent(props: {
  today: TodayResponse;
  asOf: string | null;
  offline: boolean;
  now: number;
  active: boolean;
}) {
  const { today, now, active } = props;
  const items = useScheduleItems().data?.items;
  const settings = useSettings().data;
  const stopName = useStopName();
  const [skipError, setSkipError] = useState<string>();
  const skip = useConfirmSkip(() => {
    setSkipError(undefined);
  }, setSkipError);

  const { next, later } = splitToday(today, items, now);
  const firstLeg = next?.option?.legs[0];
  const departures = useDepartures(firstLeg?.from_stop_id, active);
  // No answer for this stop (offline, error, not loaded) is "scheduled", never live (§5.5).
  const live = firstLeg === undefined ? SCHEDULED : liveInfoFor(departures.data, firstLeg);
  const routes = routesToWatch(next === null ? later : [next, ...later]);
  const alerts = alertsForRoutes(useAlerts(routes, active).data, routes);
  const feed = departures.data?.realtime;

  return (
    <>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.date}>{formatDayHeading(today.date)}</Text>
          <Text style={styles.title} accessibilityRole="header">
            {s.title}
          </Text>
        </View>
        {feed !== undefined && (
          <Pill
            label={feed === 'live' ? s.feed.live : s.feed.notLive}
            tone={feed === 'live' ? 'good' : 'muted'}
          />
        )}
      </View>

      {props.asOf !== null && (
        <Card>
          <Text accessibilityRole="alert" style={styles.body}>
            {fill(props.offline ? s.asOf.offline : s.asOf.other, { time: props.asOf })}
          </Text>
        </Card>
      )}

      {alerts.map((a) => (
        <ServiceAlertCard key={a.id} alert={a} />
      ))}

      {next === null && later.length === 0 && <Empty items={items} settings={settings} />}

      {next !== null && (
        <NextCommute
          view={next}
          live={live}
          now={now}
          stopName={stopName}
          skipPending={skip.pending}
          onSkip={() => {
            skip.confirm(next);
          }}
        />
      )}
      {skipError !== undefined && <ErrorText>{skipError}</ErrorText>}

      {later.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {s.laterToday}
          </Text>
          <ListGroup>
            {later.map((v) => (
              <LaterRow key={v.id} view={v} />
            ))}
          </ListGroup>
        </View>
      )}

      {today.campus_data === 'stand_in' && (next !== null || later.length > 0) && (
        <Note>{s.campusStandIn}</Note>
      )}
    </>
  );
}

const labelOf = (v: CommuteView) => v.item?.label ?? s.classFallback;

function NextCommute(props: {
  view: CommuteView;
  live: LiveInfo;
  now: number;
  stopName: StopName;
  skipPending: boolean;
  onSkip: () => void;
}) {
  const { view, live } = props;
  const skipButton = view.canSkip && (
    <Button
      label={s.skip}
      variant="secondary"
      disabled={props.skipPending}
      onPress={props.onSkip}
      style={styles.flex}
    />
  );

  if (view.status === 'no_route' || view.status === 'expired') {
    const title =
      view.kind === 'return'
        ? s.returnNoRoute.title
        : view.status === 'no_route'
          ? s.noRoute.title
          : s.expired.title;
    const body =
      view.kind === 'return'
        ? s.returnNoRoute.body
        : view.status === 'no_route'
          ? s.noRoute.body
          : view.walkInsteadMinutes !== null
            ? fill(s.walkInstead, { minutes: view.walkInsteadMinutes })
            : null;
    return (
      <>
        <Card>
          <View accessible>
            <Text style={styles.cardTitle}>{fill(title, { label: labelOf(view) })}</Text>
            {body !== null && <Text style={styles.body}>{body}</Text>}
          </View>
        </Card>
        {skipButton}
      </>
    );
  }

  const option = view.option;
  const first = option?.legs[0];
  if (option === null || first === undefined) return null;
  const countdown = leaveCountdown(leaveAtShown(option, live), props.now);
  const stop = props.stopName(first.from_stop_id) ?? s.trip.unknownStop;
  const delayed = live.kind === 'live' && live.delaySecs !== 0;
  const arrive = formatClock(option.door_arrival_at);
  const detail =
    view.kind === 'return'
      ? fill(s.heroDetailReturn, { stop, time: arrive })
      : fill(delayed ? s.heroDetailTimetable : s.heroDetail, { stop, time: arrive });
  const busGone = live.kind === 'cancelled' || live.kind === 'skipped';
  const note = busGone
    ? live.kind === 'cancelled'
      ? s.cancelledNote
      : s.skippedNote
    : view.backup !== null
      ? backupText(view.backup)
      : view.kind === 'return' && view.lastBus !== null
        ? fill(s.lastBus, {
            time: formatClock(view.lastBus.legs[0]?.depart_at ?? view.lastBus.leave_at),
          })
        : undefined;
  const tag =
    view.kind === 'return'
      ? s.tripHome
      : view.item === null
        ? s.classFallback
        : fill(s.heroTag, { label: view.item.label, time: formatSecsOfDay(view.item.start_secs) });

  return (
    <>
      <View style={styles.statusRow}>
        <Text style={styles.statusLabel}>{s.busStatus}</Text>
        <BusStatus live={live} />
      </View>
      <HeroSplit
        label={countdown.label}
        value={countdown.value}
        unit={countdown.unit}
        tag={tag}
        headline={fill(s.headline, {
          route: routeName(first.route_id),
          time: formatClock(departShown(option, live)),
        })}
        detail={detail}
        {...(note !== undefined && { note })}
      />
      <View style={styles.actions}>
        <Button
          label={s.seeTrip}
          {...(view.canReportMissed && { accessibilityHint: s.seeTripHint })}
          onPress={() => {
            router.push(tripRoute(view.id));
          }}
          style={styles.flex}
        />
        {skipButton}
      </View>
      {view.kind === 'outbound' && view.walkInsteadMinutes !== null && (
        <Note>{fill(s.walkInstead, { minutes: view.walkInsteadMinutes })}</Note>
      )}
    </>
  );
}

function LaterRow({ view }: { view: CommuteView }) {
  const title =
    view.kind === 'return' ? fill(s.tripHomeAfter, { label: labelOf(view) }) : labelOf(view);
  const option = view.option;
  const first = option?.legs[0];
  let detail: string;
  if (view.status === 'skipped') detail = s.laterSkipped;
  else if (view.status === 'no_route') detail = s.laterNoRoute;
  else if (view.status === 'expired') detail = s.laterExpired;
  else if (option !== null && first !== undefined) {
    detail = fill(s.laterLeave, {
      time: formatClock(option.leave_at),
      route: routeName(first.route_id),
    });
  } else detail = s.laterNoRoute;
  const value =
    view.kind === 'outbound' && view.item !== null
      ? formatSecsOfDay(view.item.start_secs)
      : formatClock(option?.leave_at ?? view.targetAt);
  return (
    <ListRow
      title={title}
      detail={detail}
      value={value}
      {...(view.status !== 'skipped' && {
        onPress: () => {
          router.push(tripRoute(view.id));
        },
      })}
    />
  );
}

function Empty({
  items,
  settings,
}: {
  items: readonly ScheduleItem[] | undefined;
  settings: SettingsResponse | undefined;
}) {
  const paused = settings?.paused_until ?? null;
  const body =
    paused !== null
      ? fill(s.empty.paused, { date: formatDate(paused) })
      : items !== undefined && items.length === 0
        ? s.empty.noClasses
        : s.empty.body;
  return (
    <Card>
      <View accessible>
        <Text style={styles.cardTitle}>{s.empty.title}</Text>
        <Text style={styles.body}>{body}</Text>
      </View>
    </Card>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.bg },
  content: { padding: theme.spacing.screen, gap: theme.spacing.blockGap },
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: theme.spacing.blockGap,
  },
  headerText: { flexShrink: 1 },
  date: { ...theme.type.bodyMedium, color: c.muted },
  title: { ...theme.type.screenTitle, color: c.ink },
  statusRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  statusLabel: { ...theme.type.label, color: c.muted },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.blockGap },
  flex: { flexGrow: 1, flexBasis: 140 },
  section: { gap: 8 },
  sectionTitle: { ...theme.type.label, color: c.muted },
  cardTitle: { ...theme.type.cardHeadline, color: c.ink },
  body: { ...theme.type.body, color: c.ink },
});
