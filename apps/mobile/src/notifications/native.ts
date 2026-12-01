import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform as RNPlatform } from 'react-native';
import { strings } from '../strings';
import {
  channels,
  LEAVE_ALERTS_CHANNEL,
  permissionFrom,
  projectIdFrom,
  type Permission,
} from './setup';

// The app's calls into expo-notifications. Decisions are made in setup.ts (tested); this file
// only wires them to the platform.

const importance = {
  high: Notifications.AndroidImportance.HIGH,
  default: Notifications.AndroidImportance.DEFAULT,
} as const;

/**
 * Show alerts that arrive while the app is open too (the test alert, and a leave alert while
 * Today is on screen). No badge: the app never sets one.
 */
export function showNotificationsInForeground(): void {
  Notifications.setNotificationHandler({
    handleNotification: () =>
      Promise.resolve({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
  });
}

/** Create (or update) the Android channels. Safe to call often; a no-op on iOS. */
export async function ensureChannels(): Promise<void> {
  if (RNPlatform.OS !== 'android') return;
  for (const c of channels) {
    await Notifications.setNotificationChannelAsync(c.id, {
      name: c.name,
      description: c.description,
      importance: importance[c.importance],
    });
  }
}

export async function getPermission(): Promise<Permission> {
  return permissionFrom(await Notifications.getPermissionsAsync());
}

/** The system prompt. Channels first: Android 13+ shows no prompt for an app without one. */
export async function requestPermission(): Promise<Permission> {
  await ensureChannels();
  return permissionFrom(
    await Notifications.requestPermissionsAsync({
      // No badge: nothing in the app sets one, so it is not asked for.
      ios: { allowAlert: true, allowSound: true, allowBadge: false },
    }),
  );
}

/** This build's EAS project ID, or null until the app has an EAS project (H3). */
export function easProjectId(): string | null {
  return projectIdFrom(Constants);
}

/** This phone's Expo push token. Never log it. */
export async function expoPushToken(projectId: string): Promise<string> {
  return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
}

/** A local notification, shown at once, on the Leave alerts channel so it looks like one. */
export async function sendLocalAlert(text: { title: string; body: string }): Promise<void> {
  await ensureChannels();
  await Notifications.scheduleNotificationAsync({
    content: { title: text.title, body: text.body },
    trigger: RNPlatform.OS === 'android' ? { channelId: LEAVE_ALERTS_CHANNEL } : null,
  });
}

/** Onboarding's test alert (05). */
export function sendTestAlert(): Promise<void> {
  return sendLocalAlert(strings.notifications.test);
}
