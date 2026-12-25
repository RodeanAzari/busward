import { Platform } from '@busward/shared';
import Constants from 'expo-constants';
import { Platform as RNPlatform } from 'react-native';
import { appConfig } from '../config';
import { easProjectId, expoPushToken, getPermission } from '../notifications/native';
import { createPushTokenSync } from '../notifications/push-token';
import { createDemoMode, createSwitchingClient } from '../demo/demo-mode';
import { locationPref } from '../location/storage';
import { newTermReminder } from '../new-term/app-reminder';
import { onboardingStore } from '../state/onboarding';
import { feedbackMemory } from '../today/feedback-storage';
import { createApiClient } from './client';
import { createQueryClient, deleteMyData as deleteAll } from './query-client';
import { fileInstallMarker } from './file-install-marker';
import { freshInstallSecretStore } from './fresh-install';
import { secureSecretStore } from './secure-secret-store';

// The app's single API client and query cache. Pure logic lives in the modules imported here;
// this file only wires them to the platform (React Native, secure store, app config). It is also
// the one place the app switches between the real server and demo mode (src/demo).

export const queryClient = createQueryClient();

/** The device secret, forgotten when left over from an earlier install (src/api/fresh-install.ts). */
export const deviceSecretStore = freshInstallSecretStore(secureSecretStore, fileInstallMarker);

/** Demo mode (src/demo): in memory only; entering and leaving clear the query cache. */
export const demoMode = createDemoMode({ queryClient, now: () => Date.now() });

const serverApi = createApiClient({
  baseUrl: appConfig.apiBaseUrl,
  fetch: (url, init) => fetch(url, init),
  secretStore: deviceSecretStore,
  device: {
    // The app ships for iOS and Android only (app.config.ts), so this parse cannot fail there.
    platform: Platform.parse(RNPlatform.OS),
    app_version: Constants.expoConfig?.version ?? '0.0.0',
  },
  // The old device's data is gone with it: refetch everything, so screens see the empty state.
  // The new device has no push token either, so send it again if alerts are allowed.
  onDeviceReplaced: () => {
    void queryClient.invalidateQueries();
    void pushToken.refresh();
  },
});

/** The client every screen uses: the demo's while in the demo, else the server's. */
export const api = createSwitchingClient(() => demoMode.client() ?? serverApi);

/** Keeps the server's push token current (notifications/push-token.ts). */
export const pushToken = createPushTokenSync({
  // In the demo there is no device: nothing is sent, so the token never meets demo mode.
  device: () => (demoMode.active() ? Promise.resolve(null) : deviceSecretStore.get()),
  permission: getPermission,
  projectId: easProjectId,
  expoToken: expoPushToken,
  put: (token) =>
    serverApi.putPushToken({ push_token: token, platform: Platform.parse(RNPlatform.OS) }),
  warn: (message) => {
    if (__DEV__) console.warn(message);
  },
});

export function deleteMyData(): Promise<void> {
  // The demo holds nothing on a server: "delete" just leaves it, keeping the student's setup.
  if (demoMode.active()) return demoMode.leave();
  return deleteAll({
    api,
    queryClient,
    resetLocalState: () => {
      onboardingStore.getState().reset();
      // The plans "Was this alert right?" was answered for (src/today/feedback.ts), and the
      // "Use my location on trips" choice (src/location), so a fresh setup asks again. The
      // new-term reminder on this phone goes too (src/new-term).
      return Promise.all([
        feedbackMemory.clear(),
        locationPref.reset(),
        newTermReminder.cancel(),
      ]).then(() => undefined);
    },
  });
}
