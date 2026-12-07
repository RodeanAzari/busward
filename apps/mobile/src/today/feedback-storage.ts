import * as SecureStore from 'expo-secure-store';
import { createFeedbackMemory, type FeedbackStorage } from './feedback';

const KEY = 'bustle.feedback_plans';

// Which plans this phone has answered "Was this alert right?" for: a JSON list of at most 20
// random plan IDs (well under the keystore's 2 kB value size), no schedule contents. Kept like
// the "Alerts are off" dismissal (notifications/alerts-off-storage.ts): the app has no other
// on-device key-value store, and adding one is a new dependency (§1).
// THIS_DEVICE_ONLY: never copied to another phone by a backup (§10.2).
const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

export const secureFeedbackStorage: FeedbackStorage = {
  read: () => SecureStore.getItemAsync(KEY, OPTIONS),
  write: (value) => SecureStore.setItemAsync(KEY, value, OPTIONS),
  clear: () => SecureStore.deleteItemAsync(KEY, OPTIONS),
};

/** The app's one memory of answered plans: Today's card and "Delete my data" share it. */
export const feedbackMemory = createFeedbackMemory(secureFeedbackStorage);
