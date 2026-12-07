import * as SecureStore from 'expo-secure-store';
import { createLocationPref, type LocationPref, type PrefStorage } from './consent';

const KEY = 'bustle.trip_location';

// The "Use my location on trips" choice, beside the device secret in the keystore for the same
// reason as the alerts-off flag (notifications/alerts-off-storage.ts): the app has no other
// key-value store. It holds "on" or "off", never a position. THIS_DEVICE_ONLY: not copied to
// another phone by a backup (§10.2).
const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

const secureStorage: PrefStorage = {
  read: async (): Promise<LocationPref> => {
    const v = await SecureStore.getItemAsync(KEY, OPTIONS);
    return v === 'on' || v === 'off' ? v : 'unset';
  },
  write: (pref) => SecureStore.setItemAsync(KEY, pref, OPTIONS),
  clear: () => SecureStore.deleteItemAsync(KEY, OPTIONS),
};

/** The app's one copy of the choice. */
export const locationPref = createLocationPref(secureStorage);
