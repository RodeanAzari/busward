import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { pushToken } from '../../api/instance';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import {
  ensureChannels,
  getPermission,
  requestPermission,
  sendTestAlert,
} from '../../notifications/native';
import {
  alertsScreen,
  type Permission,
  type TestStatus,
  type TokenStatus,
} from '../../notifications/setup';
import { OnboardingScreen } from '../../onboarding/OnboardingScreen';
import { routes } from '../../onboarding/steps';
import { strings } from '../../strings';
import { lightTheme as theme } from '../../theme/tokens';

const s = strings.onboarding.alerts;

/** Never a token, secret or body in a log (CLAUDE.md §8): the error's name only. */
function warn(what: string, error: unknown) {
  if (__DEV__) console.warn(what, error instanceof Error ? error.name : typeof error);
}

/**
 * 05-turn-on-alerts, step 4 of 4: what the alerts say, then the system prompt, the push token to
 * the server and a test alert. Saying no still finishes setup; the screen says once how to turn
 * alerts on later and never asks again (CLAUDE.md §5.5).
 */
export default function TurnOnAlerts() {
  const [permission, setPermission] = useState<Permission | null>(null);
  const [asking, setAsking] = useState(false);
  const [token, setToken] = useState<TokenStatus>('idle');
  const [test, setTest] = useState<TestStatus>('idle');
  const ui = alertsScreen({ permission, asking, token, test });

  const register = useCallback(() => {
    setToken('registering');
    pushToken.register().then(
      (result) => {
        // No EAS project yet (H3): only development builds get here; the server cannot push.
        // push-token.ts warns about that once per session.
        setToken(result);
      },
      (error: unknown) => {
        warn('Push token registration failed', error);
        setToken('failed');
      },
    );
  }, []);

  const onPermission = useCallback(
    (p: Permission) => {
      setPermission(p);
      if (p === 'granted') register();
    },
    [register],
  );

  // Channels before anything else (Android 13+), then the current answer: on Android 12 and
  // below, or after an earlier "Allow", it is already granted and the prompt is skipped.
  useEffect(() => {
    let live = true;
    ensureChannels()
      .then(getPermission)
      .then(
        (p) => {
          if (live) onPermission(p);
        },
        (error: unknown) => {
          warn('Notification permission check failed', error);
          if (live) setPermission('undetermined');
        },
      );
    return () => {
      live = false;
    };
  }, [onPermission]);

  const allow = () => {
    setAsking(true);
    requestPermission()
      .then(onPermission, (error: unknown) => {
        warn('Notification permission request failed', error);
        setPermission('denied');
      })
      .finally(() => {
        setAsking(false);
      });
  };

  const sendTest = () => {
    sendTestAlert().then(
      () => {
        setTest('sent');
      },
      (error: unknown) => {
        warn('Test alert failed', error);
        setTest('failed');
      },
    );
  };

  const finish = () => {
    // Setup is done once the server holds a stop and classes (app/index.tsx); nothing to store.
    router.replace(routes.today);
  };

  return (
    <OnboardingScreen
      step={4}
      title={s.title}
      subtitle={s.subtitle}
      footer={
        <>
          {ui.deniedNote && (
            <Text style={styles.note} accessibilityLiveRegion="polite">
              {s.denied}
            </Text>
          )}
          {ui.tokenRetry && (
            <View style={styles.block}>
              <Text style={styles.error} accessibilityLiveRegion="polite">
                {s.tokenFailed}
              </Text>
              <Button label={s.retry} variant="secondary" onPress={register} />
            </View>
          )}
          {ui.testNote !== null && (
            <Text
              style={ui.testNote === 'sent' ? styles.note : styles.error}
              accessibilityLiveRegion="polite"
            >
              {ui.testNote === 'sent' ? s.testSent : s.testFailed}
            </Text>
          )}
          {ui.primary === 'allow' && (
            <Button
              label={ui.primaryBusy ? s.asking : s.allow}
              disabled={ui.primaryBusy}
              busy={ui.primaryBusy}
              onPress={allow}
            />
          )}
          {ui.primary === 'done' && (
            <Button label={s.done} accessibilityHint={s.doneHint} onPress={finish} />
          )}
          {ui.test && <Button label={s.test} variant="secondary" onPress={sendTest} />}
          {ui.notNow && <Button label={s.notNow} variant="text" onPress={finish} />}
        </>
      }
    >
      <Example
        kind={s.exampleHeadsUpKind}
        title={s.exampleHeadsUpTitle}
        body={s.exampleHeadsUpBody}
      />
      <Example kind={s.exampleUpdateKind} title={s.exampleUpdateTitle} body={s.exampleUpdateBody} />
      <Example kind={s.exampleLeaveKind} title={s.exampleLeaveTitle} body={s.exampleLeaveBody} />
      <Text style={styles.limit}>{s.fullBuses}</Text>
    </OnboardingScreen>
  );
}

/** One alert kind, as the design's notification cards show it (wording only, no sample data). */
function Example({ kind, title, body }: { kind: string; title: string; body: string }) {
  return (
    <Card>
      <View accessible accessibilityLabel={`${kind}: ${title}. ${body}`} style={styles.example}>
        <Text style={styles.kind}>{kind}</Text>
        <Text style={styles.exampleTitle}>{title}</Text>
        <Text style={styles.exampleBody}>{body}</Text>
      </View>
    </Card>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  block: { gap: theme.spacing.blockGap / 2 },
  example: { gap: 2 },
  kind: { ...theme.type.label, color: c.chipInk },
  exampleTitle: { ...theme.type.rowTitle, color: c.ink },
  exampleBody: { ...theme.type.secondary, color: c.muted },
  limit: { ...theme.type.body, color: c.ink },
  note: { ...theme.type.secondary, color: c.muted, textAlign: 'center' },
  error: { ...theme.type.body, color: c.warn, textAlign: 'center' },
});
