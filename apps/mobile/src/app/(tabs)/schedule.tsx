import type { ScheduleItem, SkipRequest } from '@busward/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAddSkip, usePause, useRemoveSkip, useSkips } from '../../api/daily-hooks';
import { useScheduleItems, useSettings } from '../../api/hooks';
import { formatClock } from '../../class-entry/clock';
import { formatDate, transitToday } from '../../class-entry/dates';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Chip } from '../../components/Chip';
import { ListGroup, ListRow } from '../../components/ListRow';
import { TabScreen } from '../../components/TabScreen';
import { editClassRoute, routes } from '../../onboarding/steps';
import {
  classCount,
  classDetail,
  dateWithDay,
  dayHeading,
  dayName,
  dayShort,
} from '../../schedule/labels';
import { isPaused } from '../../schedule/pause';
import { PauseSheet } from '../../schedule/PauseSheet';
import { SkipSheet, type SkippableClass } from '../../schedule/SkipSheet';
import {
  campusBlocks,
  currentItems,
  dayTabs,
  daySkipped,
  initialDay,
  itemsOnWeekday,
  nextDateOn,
  nextOccurrence,
  skipClassRequest,
  skipDayRequest,
  skipFor,
  type IsoWeekday,
} from '../../schedule/week';
import { strings } from '../../strings';
import { fill } from '../../strings/format';
import { lightTheme as theme } from '../../theme/tokens';

const s = strings.schedule;
/** CLAUDE.md §5.1 default, used only until settings load. */
const DEFAULT_HOME_GAP_MIN = 180;

/**
 * 16-schedule (Phase 1 parts): classes by weekday in campus blocks, each opening the edit
 * screen; skip a class or a day, with undo; pause and resume. Left out: "Fall term" (no
 * academic calendar yet, H6), "leave about" (planned only for today, on the Today tab) and
 * the food card (Phase 2). "Import timetable" (the design's "New timetable", M8) opens the
 * timetable import.
 */
export default function Schedule() {
  const items = useScheduleItems();
  const settings = useSettings();
  const skips = useSkips();
  const addSkip = useAddSkip();
  const removeSkip = useRemoveSkip();
  const pause = usePause();
  const [chosenDay, setChosenDay] = useState<IsoWeekday | null>(null);
  const [sheet, setSheet] = useState<'none' | 'skip' | 'pause'>('none');

  const today = transitToday(new Date());

  if (items.data === undefined) {
    return (
      <TabScreen title={s.title}>
        {items.isError ? (
          <>
            <Text style={styles.error} accessibilityLiveRegion="polite">
              {s.loadFailed}
            </Text>
            <Button label={s.retry} variant="secondary" onPress={() => void items.refetch()} />
          </>
        ) : (
          <Text style={styles.note}>{s.loading}</Text>
        )}
      </TabScreen>
    );
  }

  const current = currentItems(items.data.items, today);
  const tabs = dayTabs(current);
  const day = chosenDay ?? initialDay(tabs, today);
  const date = nextDateOn(today, day);
  const dayItems = itemsOnWeekday(current, day);
  const skipList = skips.data?.skips ?? [];
  const wholeDaySkipped = daySkipped(skipList, date);
  const blocks = campusBlocks(dayItems, settings.data?.home_gap_min ?? DEFAULT_HOME_GAP_MIN);
  const pausedUntil = settings.data?.paused_until ?? null;

  const rows = dayItems.map((item) => {
    const occurs = nextOccurrence(item, day, today);
    const skip = occurs === null ? null : skipFor(skipList, item.id, occurs);
    return { item, occurs, skip };
  });
  const rowOf = (item: ScheduleItem) => rows.find((r) => r.item.id === item.id);
  const skippable: SkippableClass[] = rows.flatMap((r) =>
    r.occurs !== null && r.skip === null
      ? [{ id: r.item.id, label: r.item.label, date: r.occurs }]
      : [],
  );

  const skipNow = (body: SkipRequest) => {
    addSkip.mutate(body, {
      onSuccess: () => {
        setSheet('none');
      },
    });
  };

  return (
    <TabScreen title={s.title}>
      {current.length === 0 && <Text style={styles.body}>{s.empty}</Text>}

      {pausedUntil !== null && isPaused(pausedUntil, today) && (
        <Card tone="prompt">
          <Text style={styles.prompt}>{fill(s.paused, { date: formatDate(pausedUntil) })}</Text>
          {pause.isError && (
            <Text style={styles.error} accessibilityLiveRegion="polite">
              {s.resumeFailed}
            </Text>
          )}
          <Button
            label={s.resume}
            variant="secondary"
            disabled={pause.isPending}
            onPress={() => {
              pause.mutate(null);
            }}
          />
        </Card>
      )}

      <View style={styles.days} accessibilityRole="radiogroup">
        {tabs.map((t) => (
          <Chip
            key={t.weekday}
            role="radio"
            label={fill(s.dayLabel, { day: dayShort(t.weekday), count: classCount(t.count) })}
            accessibilityLabel={fill(s.dayA11y, {
              day: dayName(t.weekday),
              count: classCount(t.count),
            })}
            selected={t.weekday === day}
            onPress={() => {
              setChosenDay(t.weekday);
            }}
          />
        ))}
      </View>
      <Text style={styles.note}>{dayHeading(date, today)}</Text>

      {wholeDaySkipped && (
        <Card tone="prompt">
          <Text style={styles.prompt}>{fill(s.daySkipped, { date: dateWithDay(date) })}</Text>
          <Button
            label={fill(s.undoDay, { date: dateWithDay(date) })}
            variant="secondary"
            disabled={removeSkip.isPending}
            onPress={() => {
              removeSkip.mutate(skipDayRequest(date));
            }}
          />
        </Card>
      )}

      {dayItems.length === 0 && current.length > 0 && (
        <Text style={styles.body}>{fill(s.noClassesDay, { day: dayName(day) })}</Text>
      )}

      {blocks.map((block) => (
        <View key={block.items[0]?.id} style={styles.block}>
          <Text style={styles.blockLabel}>{s.busToCampus}</Text>
          <ListGroup>
            {block.items.map((item) => (
              <ListRow
                key={item.id}
                title={item.label}
                detail={[classDetail(item), statusLine(rowOf(item), date)]
                  .filter((p) => p !== null)
                  .join(strings.onboarding.checkClasses.partSeparator)}
                accessibilityHint={s.editHint}
                onPress={() => {
                  router.push(editClassRoute(item.id));
                }}
              />
            ))}
          </ListGroup>
          <Text style={styles.blockLabel}>
            {fill(s.busHome, { time: formatClock(block.endSecs) })}
          </Text>
        </View>
      ))}

      {rows
        .filter((r) => r.skip === 'class' && r.occurs !== null)
        .map(({ item, occurs }) => (
          <Button
            key={item.id}
            label={fill(s.undoClass, { label: item.label })}
            variant="secondary"
            disabled={removeSkip.isPending}
            onPress={() => {
              if (occurs !== null) removeSkip.mutate(skipClassRequest(item.id, occurs));
            }}
          />
        ))}
      {removeSkip.isError && (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {s.undoFailed}
        </Text>
      )}

      <View style={styles.actions}>
        <Button
          label={s.addClass}
          variant="secondary"
          style={styles.action}
          onPress={() => {
            router.push(routes.newClass);
          }}
        />
        <Button
          label={s.importTimetable}
          variant="secondary"
          style={styles.action}
          onPress={() => {
            router.push(routes.importTimetable);
          }}
        />
        {current.length > 0 && (
          <Button
            label={s.skipOrPause}
            variant="secondary"
            style={styles.action}
            onPress={() => {
              addSkip.reset();
              pause.reset();
              setSheet('skip');
            }}
          />
        )}
      </View>

      <SkipSheet
        visible={sheet === 'skip'}
        onClose={() => {
          setSheet('none');
        }}
        day={wholeDaySkipped || dayItems.length === 0 ? null : date}
        classes={wholeDaySkipped ? [] : skippable}
        pending={addSkip.isPending}
        failed={addSkip.isError}
        onSkipDay={(d) => {
          skipNow(skipDayRequest(d));
        }}
        onSkipClass={(c) => {
          skipNow(skipClassRequest(c.id, c.date));
        }}
        onPause={() => {
          setSheet('pause');
        }}
      />
      <PauseSheet
        visible={sheet === 'pause'}
        onClose={() => {
          setSheet('skip');
        }}
        today={today}
        pending={pause.isPending}
        failed={pause.isError}
        onConfirm={(until) => {
          pause.mutate(until, {
            onSuccess: () => {
              setSheet('none');
            },
          });
        }}
      />
    </TabScreen>
  );
}

/** Why a class will not meet on the date shown, in words; null when it will. */
function statusLine(
  row: { occurs: string | null; skip: 'class' | 'day' | null } | undefined,
  shownDate: string,
): string | null {
  if (row === undefined) return null;
  if (row.occurs === null) return s.noMore;
  if (row.skip === 'class') return fill(s.skippedClass, { date: dateWithDay(row.occurs) });
  if (row.skip === 'day') return s.skippedDay;
  // Every other week, an excluded date or a class that starts later.
  if (row.occurs !== shownDate) return fill(s.notThisWeek, { date: dateWithDay(row.occurs) });
  return null;
}

const c = theme.colours;
const styles = StyleSheet.create({
  days: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  block: { gap: theme.spacing.blockGap / 2 },
  blockLabel: { ...theme.type.label, color: c.accent },
  note: { ...theme.type.secondary, color: c.muted },
  body: { ...theme.type.body, color: c.muted },
  prompt: { ...theme.type.body, color: c.promptInk },
  error: { ...theme.type.body, color: c.warn },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.blockGap },
  action: { flexGrow: 1, flexBasis: 140 },
});
