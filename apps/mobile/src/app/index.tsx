import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { placesQuery, scheduleItemsQuery } from '../api/hooks';
import { deviceSecretStore, queryClient } from '../api/instance';
import { launchRoute, type LaunchState } from '../onboarding/steps';
import { strings } from '../strings';
import { lightTheme as theme } from '../theme/tokens';

/** Whether setup is done, from what the server holds (see `launchRoute` for why). */
async function launchState(): Promise<LaunchState> {
  // No secret means a fresh install: no network call, and no device registered just by opening.
  // A secret left in the iOS Keychain by an earlier install is dropped here (api/fresh-install.ts).
  if ((await deviceSecretStore.get()) === null) return { hasSecret: false };
  try {
    // No retries here: a student offline at launch should reach Today quickly.
    const [places, schedule] = await Promise.all([
      queryClient.query({ ...placesQuery, retry: false }),
      queryClient.query({ ...scheduleItemsQuery, retry: false }),
    ]);
    return {
      hasSecret: true,
      setup: { places: places.places.length, items: schedule.items.length },
    };
  } catch (error) {
    // Unreachable or failed: launchRoute sends a set-up install to Today, which works offline.
    // The error's name only: never a body or the secret (CLAUDE.md §8).
    if (__DEV__)
      console.warn('Launch check failed', error instanceof Error ? error.name : typeof error);
    return { hasSecret: true, setup: 'unreachable' };
  }
}

export default function Index() {
  const [route, setRoute] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    launchState().then(
      (state) => {
        if (live) setRoute(launchRoute(state));
      },
      // The keystore itself failed: start setup, which registers a fresh device.
      () => {
        if (live) setRoute(launchRoute({ hasSecret: false }));
      },
    );
    return () => {
      live = false;
    };
  }, []);

  if (route === null) {
    return (
      <View style={styles.wrap}>
        <ActivityIndicator
          color={theme.colours.accent}
          accessibilityLabel={strings.onboarding.loading}
        />
      </View>
    );
  }
  return <Redirect href={route} />;
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colours.bg,
  },
});
