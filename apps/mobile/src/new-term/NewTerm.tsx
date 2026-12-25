import type { ScheduleItem } from '@busward/shared';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { getAcademicCalendar, newerCalendar } from '../api/campus';
import { useScheduleItems } from '../api/hooks';
import { api } from '../api/instance';
import { academicCalendar } from '../campus/calendar';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { useDemoActive } from '../demo/ui';
import { routes } from '../onboarding/steps';
import { strings } from '../strings';
import { lightTheme as theme } from '../theme/tokens';
import { useForeground } from '../today/useActive';
import { newTermReminder } from './app-reminder';
import { newTermBody } from './reminder';
import { termToPrompt, termToRemind } from './rule';

// Asking for the new term's timetable: the card on Today and the reminder on the phone. The
// rules are in rule.ts and reminder.ts (tested). Undesigned: the prompt card (DESIGN.md).

const s = strings.newTerm;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The server's calendar, or the bundled one until it answers (so also offline). */
function useAcademicCalendar(enabled: boolean) {
  const { data } = useQuery({
    queryKey: ['academic-calendar'],
    queryFn: ({ signal }) => getAcademicCalendar(api, academicCalendar.campusId, { signal }),
    staleTime: DAY_MS,
    enabled,
  });
  return newerCalendar(academicCalendar, data);
}

/** Today: "import your new timetable", in the weeks around a term the student has no class in. */
export function NewTermCard(props: { items: readonly ScheduleItem[] | undefined; now: number }) {
  const demo = useDemoActive();
  const calendar = useAcademicCalendar(!demo);
  const prompt = termToPrompt({ calendar, items: props.items, now: props.now });
  if (demo || prompt === null) return null;
  return (
    <Card tone="prompt">
      <View accessible>
        <Text style={styles.title} accessibilityRole="header">
          {s.title}
        </Text>
        <Text style={styles.body}>{newTermBody(prompt)}</Text>
      </View>
      <Button
        label={s.import}
        accessibilityHint={s.importHint}
        onPress={() => {
          router.push(routes.importTimetable);
        }}
      />
    </Card>
  );
}

/**
 * Mounted once, with the tabs (so only after setup). Brings the phone's reminder up to date when
 * the schedule or calendar loads or changes, and each time the app comes to the front (alerts
 * may have been allowed in the phone's settings meanwhile). Until the schedule has loaded, and
 * in the demo, an earlier reminder is left as it is. Renders nothing.
 */
export function NewTermReminder() {
  const foreground = useForeground();
  const demo = useDemoActive();
  const calendar = useAcademicCalendar(!demo);
  const items = useScheduleItems().data?.items;
  useEffect(() => {
    if (!foreground || demo || items === undefined) return;
    newTermReminder
      .sync(termToRemind({ calendar, items, now: Date.now() }))
      .catch((error: unknown) => {
        // The error's name only (CLAUDE.md §8). Tried again next time the app is opened.
        if (__DEV__)
          console.warn('New-term reminder failed', error instanceof Error ? error.name : '');
      });
  }, [foreground, demo, calendar, items]);
  return null;
}

const c = theme.colours;
const styles = StyleSheet.create({
  title: { ...theme.type.cardHeadline, color: c.promptInk },
  body: { ...theme.type.body, color: c.ink },
});
