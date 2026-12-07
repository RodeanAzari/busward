import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { locationPref } from '../location/storage';
import { requestLocationPermission } from '../location/native';
import { setLocationPermission, useLocationConsent } from '../location/TripLocation';
import { OnboardingScreen } from '../onboarding/OnboardingScreen';
import { strings } from '../strings';
import { lightTheme as theme } from '../theme/tokens';

const s = strings.tripLocation;

/** Never a position or body in a log (CLAUDE.md §8): the error's name only. */
function warn(what: string, error: unknown) {
  if (__DEV__) console.warn(what, error instanceof Error ? error.name : typeof error);
}

function close() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

/**
 * The explanation before the location prompt (CLAUDE.md §8, §2.4; founder decision 2026-12-07):
 * what is sent, why, how long it is kept, and that everything works without it. "While using"
 * only. Opened by itself once from Today in a trip window, or from the Settings switch.
 */
export default function TripLocationScreen() {
  const { permission } = useLocationConsent();
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);

  const save = (pref: 'on' | 'off') => {
    locationPref.set(pref).catch((error: unknown) => {
      warn('Saving the location choice failed', error);
    });
  };

  const openSettings = () => {
    setOpenFailed(false);
    Linking.openSettings().catch((error: unknown) => {
      warn('Opening settings failed', error);
      setOpenFailed(true);
    });
  };

  const allow = () => {
    save('on');
    if (permission === 'granted') {
      close();
      return;
    }
    if (permission === 'blocked') {
      setRefused(true);
      return;
    }
    setAsking(true);
    requestLocationPermission()
      .then(
        (p) => {
          setLocationPermission(p);
          if (p === 'granted') close();
          else setRefused(true);
        },
        (error: unknown) => {
          warn('Location permission request failed', error);
          setRefused(true);
        },
      )
      .finally(() => {
        setAsking(false);
      });
  };

  const footer = refused ? (
    <>
      <Button
        label={s.openSettings}
        accessibilityHint={s.openSettingsHint}
        onPress={openSettings}
      />
      <Button label={s.done} variant="text" onPress={close} />
    </>
  ) : (
    <>
      <Button
        label={asking ? s.asking : s.allow}
        // Already allowed (for "Stops near me"): Allow just turns sending on, no prompt.
        {...(permission !== 'granted' && { accessibilityHint: s.allowHint })}
        disabled={asking}
        busy={asking}
        onPress={allow}
      />
      <Button
        label={s.notNow}
        variant="text"
        accessibilityHint={s.notNowHint}
        disabled={asking}
        onPress={() => {
          save('off');
          close();
        }}
      />
    </>
  );

  return (
    <OnboardingScreen title={s.title} subtitle={s.subtitle} footer={footer}>
      <Card>
        <Point title={s.whatTitle} body={s.what} />
        <Point title={s.whyTitle} body={s.why} />
        <Point title={s.keptTitle} body={s.kept} />
        <Point title={s.withoutTitle} body={s.without} />
      </Card>
      {refused ? (
        <Text style={styles.body} accessibilityLiveRegion="polite">
          {s.refused}
        </Text>
      ) : (
        permission !== 'granted' && <Text style={styles.note}>{s.phoneAsks}</Text>
      )}
      {openFailed && (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {s.openFailed}
        </Text>
      )}
    </OnboardingScreen>
  );
}

function Point({ title, body }: { title: string; body: string }) {
  return (
    <View accessible style={styles.point}>
      <Text style={styles.pointTitle}>{title}</Text>
      <Text style={styles.body}>{body}</Text>
    </View>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  point: { gap: 2 },
  pointTitle: { ...theme.type.bodyMedium, color: c.ink },
  body: { ...theme.type.body, color: c.ink },
  note: { ...theme.type.secondary, color: c.muted },
  error: { ...theme.type.body, color: c.warn },
});
