import type { ScheduleItem, SettingsResponse, TodayResponse } from '@busward/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useScheduleItems, useSettings } from '../../api/hooks';
import { useAlerts, useToday } from '../../api/today';
import { academicCalendar } from '../../campus/calendar';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { HeroSplit } from '../../components/HeroSplit';
import { ListGroup, ListRow } from '../../components/ListRow';
import { Pill } from '../../components/Pill';
import { formatDate } from '../../class-entry/dates';
import { DemoPanel } from '../../demo/ui';
import { useOfferTripLocation } from '../../location/TripLocation';
import { AlertsOffCard } from '../../notifications/AlertsOff';
import { NewTermCard } from '../../new-term/NewTerm';
import { strings } from '../../strings';
import { fill } from '../../strings/format';
import { lightTheme as theme } from '../../theme/tokens';
import { FeedbackPrompt } from '../../today/FeedbackPrompt';
import { NextClassCard } from '../../today/NextClassCard';
import { useNextClass } from '../../today/useNextClass';
import { useSkipReturnWhenAway } from '../../today/useSkipReturnWhenAway';
import { alertsForTrips, routesToWatch, stopsToWatch } from '../../today/alerts';
import {
  BusStatus,
  ErrorText,
  Note,
  PositionWalk,
  WeatherNote,
  ServiceAlerts,
  useConfirmSkip,
  useStopName,
} from '../../today/parts';
import { tripRoute } from '../../today/routes';
import { todayScreenState } from '../../today/screen-state';
import { formatClock, formatDayHeading, formatSecsOfDay } from '../../today/time';
import type { StopName } from '../../today/trip';
import { useNow, useRefetchOnActive, useScreenActive } from '../../today/useActive';
import {
  backupText,
  calendarReason,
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
        <DemoPanel />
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
  const nextClass = useNextClass(today, now, active);
  const skippedHome = useSkipReturnWhenAway(today, next, now, active);
  // Away from campus before a later class: its bus replaces the trip home (founder 2026-12-09).
  const shown = next?.kind === 'return' && nextClass.away ? null : next;
  useOfferTripLocation(today, now, active);
  const trips = stopsToWatch(next === null ? later : [next, ...later]);
  const alerts = alertsForTrips(useAlerts(routesToWatch(trips), active).data, trips);
  // Only once the monitor has started; before that no claim is made either way (§5.5).
  const feed = next?.feed ?? null;

  return (
    <>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.date}>{formatDayHeading(today.date)}</Text>
          <Text style={styles.title} accessibilityRole="header">
            {s.title}
          </Text>
        </View>
        {feed !== null && (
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

      <ServiceAlerts alerts={alerts} />

      {next === null && later.length === 0 && (
        <Empty date={today.date} items={items} settings={settings} />
      )}

      {shown !== null && (
        <NextCommute
          view={shown}
          now={now}
          stopName={stopName}
          skipPending={skip.pending}
          onSkip={() => {
            skip.confirm(shown);
          }}
        />
      )}
      {skipError !== undefined && <ErrorText>{skipError}</ErrorText>}

      <NextClassCard next={nextClass} now={now} />
      {skippedHome && <Note>{strings.today.nextClass.awaySkippedHome}</Note>}

      <NewTermCard items={items} now={now} />

      <AlertsOffCard />

      <FeedbackPrompt today={today} items={items} now={now} active={active} />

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
  now: number;
  stopName: StopName;
  skipPending: boolean;
  onSkip: () => void;
}) {
  const { view } = props;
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

  const bus = view.bus;
  const first = bus?.option.legs[0];
  if (bus === null || first === undefined) return null;
  const { live } = bus;
  const countdown = leaveCountdown(bus.leaveAt, props.now);
  const stop = props.stopName(first.from_stop_id) ?? s.trip.unknownStop;
  const arrive = formatClock(bus.doorArrivalAt);
  const detail =
    view.kind === 'return'
      ? fill(s.heroDetailReturn, { stop, time: arrive })
      : fill(s.heroDetail, { stop, time: arrive });
  const problemNote =
    live.kind === 'cancelled'
      ? s.cancelledNote
      : live.kind === 'skipped'
        ? s.skippedNote
        : live.kind === 'transfer'
          ? s.transferNote
          : undefined;
  const note =
    problemNote !== undefined
      ? problemNote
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
          time: formatClock(bus.departsAt),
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
      <PositionWalk minutes={view.positionWalkMin} />
      <WeatherNote weather={view.weather} />
      {view.kind === 'outbound' && view.walkInsteadMinutes !== null && (
        <Note>{fill(s.walkInstead, { minutes: view.walkInsteadMinutes })}</Note>
      )}
    </>
  );
}

function LaterRow({ view }: { view: CommuteView }) {
  const title =
    view.kind === 'return' ? fill(s.tripHomeAfter, { label: labelOf(view) }) : labelOf(view);
  const bus = view.bus;
  const first = bus?.option.legs[0];
  let detail: string;
  if (view.status === 'skipped') detail = s.laterSkipped;
  else if (view.status === 'no_route') detail = s.laterNoRoute;
  else if (view.status === 'expired') detail = s.laterExpired;
  else if (bus !== null && first !== undefined) {
    // The timetable's leave time, labelled scheduled in the string (§5.5).
    detail = fill(s.laterLeave, {
      time: formatClock(bus.option.leave_at),
      route: routeName(first.route_id),
    });
  } else detail = s.laterNoRoute;
  const value =
    view.kind === 'outbound' && view.item !== null
      ? formatSecsOfDay(view.item.start_secs)
      : formatClock(bus?.option.leave_at ?? view.targetAt);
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
  date,
  items,
  settings,
}: {
  date: string;
  items: readonly ScheduleItem[] | undefined;
  settings: SettingsResponse | undefined;
}) {
  const paused = settings?.paused_until ?? null;
  const body =
    paused !== null
      ? fill(s.empty.paused, { date: formatDate(paused) })
      : items !== undefined && items.length === 0
        ? s.empty.noClasses
        : (calendarReason(academicCalendar, date, items) ?? s.empty.body);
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
