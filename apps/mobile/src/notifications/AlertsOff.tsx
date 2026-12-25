import { useEffect, useState } from 'react';
import { Linking, StyleSheet, Text } from 'react-native';
import { useStore } from 'zustand';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { ListGroup, ListRow } from '../components/ListRow';
import { useDemoActive } from '../demo/ui';
import { strings } from '../strings';
import { lightTheme as theme } from '../theme/tokens';
import { useScreenActive } from '../today/useActive';
import { createDismissal, showAlertsOffCard, showAlertsOffLine } from './alerts-off';
import { secureDismissalStorage } from './alerts-off-storage';
import { getPermission } from './native';
import type { Permission } from './setup';

// "Alerts are off" on Today (dismissible, once) and Settings (always, quiet). Decisions are in
// alerts-off.ts (tested). Undesigned: built from the prompt card and a list row (DESIGN.md).

const s = strings.alertsOff;
const dismissal = createDismissal(secureDismissalStorage);

/** Never a token, secret or body in a log (CLAUDE.md §8): the error's name only. */
function warn(what: string, error: unknown) {
  if (__DEV__) console.warn(what, error instanceof Error ? error.name : typeof error);
}

/**
 * The phone's notification permission, checked again each time the screen becomes active, so
 * the card goes away when the student comes back from turning alerts on. Null until known, or
 * when the check fails (nothing is shown then).
 */
function useNotificationPermission(): Permission | null {
  const active = useScreenActive();
  const [permission, setPermission] = useState<Permission | null>(null);
  useEffect(() => {
    if (!active) return;
    let live = true;
    getPermission().then(
      (p) => {
        if (live) setPermission(p);
      },
      (error: unknown) => {
        warn('Notification permission check failed', error);
        if (live) setPermission(null);
      },
    );
    return () => {
      live = false;
    };
  }, [active]);
  return permission;
}

/** Busward's page in the phone's settings, where notifications are turned on. */
function useOpenPhoneSettings() {
  const [failed, setFailed] = useState(false);
  const open = () => {
    setFailed(false);
    Linking.openSettings().catch((error: unknown) => {
      warn('Opening settings failed', error);
      setFailed(true);
    });
  };
  return { open, failed };
}

/** Today: one gentle card while alerts are off, until the student dismisses it for good. */
export function AlertsOffCard() {
  const demo = useDemoActive();
  const permission = useNotificationPermission();
  const dismissed = useStore(dismissal.store, (st) => st.dismissed);
  const settings = useOpenPhoneSettings();
  useEffect(() => {
    void dismissal.load();
  }, []);
  if (!showAlertsOffCard({ permission, dismissed, demo })) return null;
  return (
    <Card tone="prompt">
      <Text style={styles.title} accessibilityRole="header">
        {s.title}
      </Text>
      <Text style={styles.body}>{s.body}</Text>
      <Button
        label={s.open}
        variant="secondary"
        accessibilityHint={s.openHint}
        onPress={settings.open}
      />
      {settings.failed && (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {s.openFailed}
        </Text>
      )}
      <Button
        label={s.dismiss}
        variant="text"
        accessibilityHint={s.dismissHint}
        onPress={() => {
          dismissal.dismiss().catch((error: unknown) => {
            // Hidden for this session anyway; it may show once more after a restart.
            warn('Saving the dismissal failed', error);
          });
        }}
      />
    </Card>
  );
}

/** Settings: a quiet row while alerts are off. Not dismissible. */
export function AlertsOffLine() {
  const demo = useDemoActive();
  const permission = useNotificationPermission();
  const settings = useOpenPhoneSettings();
  if (!showAlertsOffLine({ permission, demo })) return null;
  return (
    <>
      <ListGroup>
        <ListRow
          title={s.settingsRow}
          detail={s.settingsRowDetail}
          accessibilityHint={s.openHint}
          onPress={settings.open}
        />
      </ListGroup>
      {settings.failed && (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {s.openFailed}
        </Text>
      )}
    </>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  title: { ...theme.type.cardHeadline, color: c.promptInk },
  body: { ...theme.type.body, color: c.ink },
  error: { ...theme.type.body, color: c.warn },
});
