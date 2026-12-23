import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform as RNPlatform } from 'react-native';
import { NEW_TERM_REMINDER_ID, reminderContent } from '../new-term/reminder';
import type { TermReminder } from '../new-term/rule';
import { strings } from '../strings';
import { leaveNowActions } from './feedback-action';
import { LEAVE_NOW_CATEGORY, missedButtonContent } from './missed-action';
import {
  channels,
  LEAVE_ALERTS_CHANNEL,
  permissionFrom,
  projectIdFrom,
  UPDATES_CHANNEL,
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

/**
 * The leave-now category with its buttons: "I missed it" (§5.3) and two answers to "Was this
 * alert right?" (feedback-action.ts). The server names it on leave-now pushes and on updates
 * sent after them (apps/server/src/engine/alert-text.ts offersMissed); demo mode's test alert
 * names it too. Each button opens the app, so the response always reaches JS (with the app
 * killed, an action that stays in the background never does) and the student sees the re-plan.
 */
export async function ensureCategories(): Promise<void> {
  await Notifications.setNotificationCategoryAsync(
    LEAVE_NOW_CATEGORY,
    leaveNowActions().map((a) => ({ ...a, options: { opensAppToForeground: true } })),
  );
}

/**
 * Hands every notification response to `handle`: the one that launched the app (cold start)
 * and each one received while it runs. The launching response is cleared once read, so a later
 * remount does not see it again; `handle` still dedupes, as both paths can carry one response.
 */
export function listenForResponses(handle: (r: Notifications.NotificationResponse) => void) {
  const last = Notifications.getLastNotificationResponse();
  if (last !== null) {
    Notifications.clearLastNotificationResponse();
    handle(last);
  }
  return Notifications.addNotificationResponseReceivedListener(handle);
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

/**
 * A local notification, shown at once, on the Leave alerts channel so it looks like one. With
 * `missed`, it carries the leave-now buttons for that plan, as the server's push would.
 */
export async function sendLocalAlert(
  text: { title: string; body: string },
  missed: { planId: string } | null = null,
): Promise<void> {
  await ensureChannels();
  await Notifications.scheduleNotificationAsync({
    content: {
      title: text.title,
      body: text.body,
      ...(missed === null ? {} : missedButtonContent(missed.planId)),
    },
    trigger: RNPlatform.OS === 'android' ? { channelId: LEAVE_ALERTS_CHANNEL } : null,
  });
}

/** Onboarding's test alert (05). */
export function sendTestAlert(): Promise<void> {
  return sendLocalAlert(strings.notifications.test);
}

/**
 * The new-term reminder (new-term/reminder.ts), on the updates channel. Scheduling under the
 * same identifier replaces the one already there, on both systems. Android may show it a few
 * minutes late: exact alarms need a permission this does not ask for.
 */
export async function scheduleNewTermReminder(reminder: TermReminder): Promise<void> {
  await ensureChannels();
  await Notifications.scheduleNotificationAsync({
    identifier: NEW_TERM_REMINDER_ID,
    content: reminderContent(reminder),
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DATE,
      date: reminder.at,
      channelId: UPDATES_CHANNEL,
    },
  });
}

/** Does nothing when none is scheduled. */
export function cancelNewTermReminder(): Promise<void> {
  return Notifications.cancelScheduledNotificationAsync(NEW_TERM_REMINDER_ID);
}
