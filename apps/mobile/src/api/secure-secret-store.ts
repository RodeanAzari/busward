import * as SecureStore from 'expo-secure-store';
import type { SecretStore } from './secret-store';

const KEY = 'bustle.device_secret';

// THIS_DEVICE_ONLY: the keychain item is never copied to another phone by a backup or migration,
// so two phones never share one device (CLAUDE.md §10.2, §10.3). AFTER_FIRST_UNLOCK rather than
// WHEN_UNLOCKED so a notification action ("I missed it") can still call the API on a locked phone.
const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

/** The device secret in the platform keystore (iOS Keychain, Android Keystore). Nowhere else. */
export const secureSecretStore: SecretStore = {
  get: () => SecureStore.getItemAsync(KEY, OPTIONS),
  set: (secret) => SecureStore.setItemAsync(KEY, secret, OPTIONS),
  clear: () => SecureStore.deleteItemAsync(KEY, OPTIONS),
};
