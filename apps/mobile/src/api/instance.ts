import { Platform } from '@bustle/shared';
import Constants from 'expo-constants';
import { Platform as RNPlatform } from 'react-native';
import { appConfig } from '../config';
import { easProjectId, expoPushToken, getPermission } from '../notifications/native';
import { createPushTokenSync } from '../notifications/push-token';
import { onboardingStore } from '../state/onboarding';
import { createApiClient } from './client';
import { createQueryClient, deleteMyData as deleteAll } from './query-client';
import { secureSecretStore } from './secure-secret-store';

// The app's single API client and query cache. Pure logic lives in the modules imported here;
// this file only wires them to the platform (React Native, secure store, app config).

export const queryClient = createQueryClient();

export const api = createApiClient({
  baseUrl: appConfig.apiBaseUrl,
  fetch: (url, init) => fetch(url, init),
  secretStore: secureSecretStore,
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

/** Keeps the server's push token current (notifications/push-token.ts). */
export const pushToken = createPushTokenSync({
  device: () => secureSecretStore.get(),
  permission: getPermission,
  projectId: easProjectId,
  expoToken: expoPushToken,
  put: (token) => api.putPushToken({ push_token: token, platform: Platform.parse(RNPlatform.OS) }),
  warn: (message) => {
    if (__DEV__) console.warn(message);
  },
});

export function deleteMyData(): Promise<void> {
  return deleteAll({
    api,
    queryClient,
    resetLocalState: () => {
      onboardingStore.getState().reset();
    },
  });
}
