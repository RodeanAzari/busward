import * as SecureStore from 'expo-secure-store';
import type { DismissalStorage } from './alerts-off';

const KEY = 'bustle.alerts_off_dismissed';

// The app has no other on-device key-value store, and adding one is a new dependency (§1), so
// this one flag sits in the keystore beside the device secret. It holds nothing personal.
// THIS_DEVICE_ONLY: never copied to another phone by a backup (§10.2).
const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

/** Whether the student dismissed Today's "Alerts are off" card on this phone. */
export const secureDismissalStorage: DismissalStorage = {
  read: async () => (await SecureStore.getItemAsync(KEY, OPTIONS)) === '1',
  write: () => SecureStore.setItemAsync(KEY, '1', OPTIONS),
};
