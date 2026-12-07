import type { ScheduleItem, TodayResponse } from '@bustle/shared';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useStore } from 'zustand';
import { useSendFeedback } from '../api/today';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { lightTheme as theme } from '../theme/tokens';
import {
  afterFailure,
  createFeedbackMemory,
  feedbackCommute,
  VERDICTS,
  type Verdict,
} from './feedback';
import { secureFeedbackStorage } from './feedback-storage';
import { formatClock } from './time';

// "Was this alert right?" on Today, after a trip (§2.4 item 12). Which trip, and when, is in
// feedback.ts (tested). Undesigned (DESIGN.md): built from the prompt card and buttons.
// Never a modal: a card below the next commute that the student can ignore or dismiss.

const s = strings.feedback;
const memory = createFeedbackMemory(secureFeedbackStorage);

/** Never a plan ID or body in a log (CLAUDE.md §8): the error's name only. */
function warn(what: string, error: unknown) {
  if (__DEV__) console.warn(what, error instanceof Error ? error.name : typeof error);
}

function remember(planId: string) {
  memory.remember(planId).catch((error: unknown) => {
    // Hidden for this session anyway; it may ask once more after a restart.
    warn('Saving the feedback answer failed', error);
  });
}

export function FeedbackPrompt(props: {
  today: TodayResponse;
  items: readonly ScheduleItem[] | undefined;
  now: number;
  /** Today is focused and the app in front; the thanks goes when the student leaves. */
  active: boolean;
}) {
  const handled = useStore(memory.store, (st) => st.handled);
  const send = useSendFeedback();
  const [thanked, setThanked] = useState(false);
  const [failed, setFailed] = useState<Verdict | null>(null);
  useEffect(() => {
    void memory.load();
  }, []);
  useEffect(() => {
    if (!props.active) setThanked(false);
  }, [props.active]);

  if (thanked) {
    return (
      <Card tone="prompt">
        <Text style={styles.body} accessibilityRole="alert">
          {s.thanks}
        </Text>
      </Card>
    );
  }

  const commute = feedbackCommute(props.today, handled, props.now);
  const told = commute?.monitor?.told;
  if (commute === null || told === null || told === undefined) return null;
  const planId = commute.id;
  const label =
    props.items?.find((i) => i.id === commute.item_id)?.label ?? strings.today.classFallback;

  const answer = (verdict: Verdict) => {
    setFailed(null);
    send.mutate(
      { plan_id: planId, verdict },
      {
        onSuccess: () => {
          setThanked(true);
          remember(planId);
        },
        onError: (error) => {
          // A plan the server no longer has cannot take an answer: stop asking about it.
          if (afterFailure(error) === 'forget') remember(planId);
          else setFailed(verdict);
        },
      },
    );
  };

  return (
    <Card tone="prompt">
      <View accessible>
        <Text style={styles.title} accessibilityRole="header">
          {s.title}
        </Text>
        <Text style={styles.body}>
          {fill(s.detail, { label, time: formatClock(told.leave_at) })}
        </Text>
      </View>
      {VERDICTS.map((verdict) => (
        <Button
          key={verdict}
          label={s.answers[verdict]}
          variant="secondary"
          disabled={send.isPending}
          busy={send.isPending && send.variables.verdict === verdict}
          onPress={() => {
            answer(verdict);
          }}
        />
      ))}
      {send.isPending && (
        <Text style={styles.body} accessibilityLiveRegion="polite">
          {s.sending}
        </Text>
      )}
      {failed !== null && (
        <>
          <Text style={styles.error} accessibilityLiveRegion="polite">
            {s.failed}
          </Text>
          <Button
            label={s.retry}
            variant="secondary"
            onPress={() => {
              answer(failed);
            }}
          />
        </>
      )}
      <Button
        label={s.dismiss}
        variant="text"
        accessibilityHint={s.dismissHint}
        disabled={send.isPending}
        onPress={() => {
          remember(planId);
        }}
      />
    </Card>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  title: { ...theme.type.cardHeadline, color: c.promptInk },
  body: { ...theme.type.body, color: c.ink },
  error: { ...theme.type.body, color: c.warn },
});
