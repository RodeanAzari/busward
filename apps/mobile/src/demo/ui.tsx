import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useStore } from 'zustand';
import { demoMode } from '../api/instance';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { ListGroup, ListRow } from '../components/ListRow';
import { Pill } from '../components/Pill';
import { getPermission, requestPermission, sendLocalAlert } from '../notifications/native';
import { routes } from '../onboarding/steps';
import { strings } from '../strings';
import { lightTheme as theme } from '../theme/tokens';
import { demoAlertMessage, type AlertText } from './alert-text';
import { bundledDemoData } from './bundle';
import { afterAsk, afterPress, fireTestAlert, type TestAlertOutcome } from './test-alert';

// Demo mode's controls (founder decision 2026-12-01). The only ways into the demo are the
// welcome link and the Settings row below; there is no deep link or other route (§10.2).

const s = strings.demo;

export function useDemoActive(): boolean {
  return useStore(demoMode.store, (st) => st.session !== null);
}

/** Into the demo, then Today. Hidden when the bundled data is refused (bundle.ts). */
async function enterDemo(): Promise<void> {
  const data = bundledDemoData();
  if (data === null) return;
  await demoMode.enter(data);
  router.replace(routes.today);
}

/** Out of the demo, then the normal launch routing (app/index.tsx). */
async function leaveDemo(): Promise<void> {
  await demoMode.leave();
  router.replace('/');
}

/** "See a demo" on 01-welcome. */
export function DemoWelcomeLink() {
  if (bundledDemoData() === null) return null;
  return (
    <Button
      label={s.welcomeLink}
      variant="text"
      accessibilityHint={s.welcomeLinkHint}
      onPress={() => void enterDemo()}
    />
  );
}

/** The persistent "Demo" marker, in words, on every screen while in the demo. */
export function DemoMarker() {
  if (!useDemoActive()) return null;
  return (
    <View accessible accessibilityLabel={s.markerA11y}>
      <Pill label={s.marker} tone="context" />
    </View>
  );
}

/** The Settings section: enter the demo, or leave it. */
export function DemoSettings() {
  const active = useDemoActive();
  if (!active && bundledDemoData() === null) return null;
  return (
    <ListGroup>
      {active ? (
        <ListRow title={s.leave} detail={s.settingsLeaveDetail} onPress={() => void leaveDemo()} />
      ) : (
        <ListRow
          title={s.settingsRow}
          detail={s.settingsRowDetail}
          onPress={() => void enterDemo()}
        />
      )}
    </ListGroup>
  );
}

type Shown = { text: AlertText; outcome: TestAlertOutcome };

/** Top of Today in the demo: what this is, "Send test alert now", and "Leave demo". */
export function DemoPanel() {
  const session = useStore(demoMode.store, (st) => st.session);
  const [explain, setExplain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  if (session === null) return null;
  const message = demoAlertMessage(session.data.messages);

  const fire = async (send: boolean) => {
    if (message === null) return;
    setExplain(false);
    const result = await fireTestAlert(
      { message, jumpTo: (at) => demoMode.jumpTo(at), notify: sendLocalAlert },
      send,
    );
    if (result !== null) setShown(result);
  };
  const run = (task: () => Promise<void>) => {
    setBusy(true);
    task()
      .catch(() => {
        // Permission checks failed: show the alert in the app instead.
        return fire(false);
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <Card tone="prompt">
      <DemoMarker />
      <Text style={styles.body}>{s.intro}</Text>
      <Text style={styles.note}>{s.timesNote}</Text>
      {explain ? (
        <View style={styles.actions}>
          <Text style={styles.title} accessibilityRole="header">
            {s.explainTitle}
          </Text>
          <Text style={styles.body}>{s.explainBody}</Text>
          <Button
            label={s.explainContinue}
            disabled={busy}
            onPress={() => {
              run(async () => fire(afterAsk(await requestPermission()) === 'send'));
            }}
          />
          <Button
            label={s.explainNotNow}
            variant="text"
            disabled={busy}
            onPress={() => {
              run(() => fire(false));
            }}
          />
        </View>
      ) : (
        message !== null && (
          <Button
            label={s.sendAlert}
            accessibilityHint={s.sendAlertHint}
            disabled={busy}
            onPress={() => {
              run(async () => {
                const next = afterPress(await getPermission());
                if (next === 'explain') setExplain(true);
                else await fire(next === 'send');
              });
            }}
          />
        )
      )}
      {shown !== null && (
        <View style={styles.alert} accessibilityLiveRegion="polite">
          <Text style={styles.note}>{s[shown.outcome]}</Text>
          <Text style={styles.title}>{shown.text.title}</Text>
          <Text style={styles.body}>{shown.text.body}</Text>
        </View>
      )}
      <Button
        label={s.leave}
        variant="secondary"
        accessibilityHint={s.leaveHint}
        onPress={() => void leaveDemo()}
      />
    </Card>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  body: { ...theme.type.body, color: c.ink },
  note: { ...theme.type.secondary, color: c.muted },
  title: { ...theme.type.bodyMedium, color: c.ink },
  actions: { gap: theme.spacing.blockGap / 2 },
  alert: { gap: 4 },
});
