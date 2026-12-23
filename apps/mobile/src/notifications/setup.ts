import { z } from 'zod';
import { strings } from '../strings';

// Pure parts of notification setup. The calls into expo-notifications are in native.ts.

export interface ChannelDefinition {
  /** Must match the server's channelId (apps/server/src/notify/notifier.ts). */
  id: string;
  name: string;
  description: string;
  importance: 'high' | 'default';
}

const ch = strings.notifications.channels;

export const LEAVE_ALERTS_CHANNEL = 'leave-alerts';
export const UPDATES_CHANNEL = 'digests';

/**
 * Android channels (CLAUDE.md §5.4): "Leave alerts" at high importance for heads-up and leave
 * now, and a default-importance channel for everything else (what the server sends, and the
 * phone's own new-term reminder). They must exist before the permission prompt (Android 13+) and
 * before the first push arrives.
 */
export const channels: readonly ChannelDefinition[] = [
  { id: LEAVE_ALERTS_CHANNEL, ...ch.leaveAlerts, importance: 'high' },
  { id: UPDATES_CHANNEL, ...ch.digests, importance: 'default' },
];

export type Permission = 'undetermined' | 'granted' | 'denied';

/** iOS UNAuthorizationStatus values that let a notification through (authorized, provisional, ephemeral). */
const IOS_ALLOWED = new Set([2, 3, 4]);

/**
 * expo-notifications' permission answer, reduced to what the screen needs. A denial counts as
 * final even where the system would let the app ask again (Android allows a second prompt):
 * the student said no once, and we never nag (CLAUDE.md §5.5).
 */
export function permissionFrom(r: {
  status: 'granted' | 'denied' | 'undetermined';
  granted: boolean;
  ios?: { status: number } | undefined;
}): Permission {
  if (r.granted) return 'granted';
  if (r.ios !== undefined && IOS_ALLOWED.has(r.ios.status)) return 'granted';
  return r.status === 'undetermined' ? 'undetermined' : 'denied';
}

export type TokenStatus = 'idle' | 'registering' | 'registered' | 'unavailable' | 'failed';
export type TestStatus = 'idle' | 'sent' | 'failed';

export interface AlertsScreen {
  /** The main button: ask for permission, or leave setup. Null while the state is loading. */
  primary: 'allow' | 'done' | null;
  /** The primary button is waiting on the system prompt. */
  primaryBusy: boolean;
  /** "Not now": only before the student has answered. */
  notNow: boolean;
  /** "Send me a test alert": only when it can actually appear (§12.0: no dead controls). */
  test: boolean;
  /** One gentle line after a denial; nothing else asks again. */
  deniedNote: boolean;
  /** Alerts are allowed but the push token did not reach the server: say so, offer a retry. */
  tokenRetry: boolean;
  testNote: 'sent' | 'failed' | null;
}

/**
 * What 05 "Turn on alerts" shows for each permission state. `asking` is true while the system
 * prompt is up. A missing EAS project ID (`unavailable`, development builds only until H3) is not
 * shown: there is nothing the student can do about it.
 */
export function alertsScreen(state: {
  permission: Permission | null;
  asking: boolean;
  token: TokenStatus;
  test: TestStatus;
}): AlertsScreen {
  const none: AlertsScreen = {
    primary: null,
    primaryBusy: false,
    notNow: false,
    test: false,
    deniedNote: false,
    tokenRetry: false,
    testNote: null,
  };
  switch (state.permission) {
    case null:
      return none;
    case 'undetermined':
      return { ...none, primary: 'allow', primaryBusy: state.asking, notNow: !state.asking };
    case 'denied':
      return { ...none, primary: 'done', deniedNote: true };
    case 'granted':
      return {
        ...none,
        primary: 'done',
        test: true,
        tokenRetry: state.token === 'failed',
        testNote: state.test === 'idle' ? null : state.test,
      };
  }
}

/**
 * The EAS project ID that Expo push tokens are issued for. EAS builds set it; until the app has
 * an EAS project (H3) there is none, and token registration is skipped. Anything that is not a
 * UUID counts as absent.
 */
export function projectIdFrom(constants: {
  easConfig?: { projectId?: unknown } | null | undefined;
  expoConfig?: { extra?: unknown } | null | undefined;
}): string | null {
  const fromEas = z.uuid().safeParse(constants.easConfig?.projectId);
  if (fromEas.success) return fromEas.data;
  const extra = z
    .object({ eas: z.object({ projectId: z.uuid() }) })
    .safeParse(constants.expoConfig?.extra);
  return extra.success ? extra.data.eas.projectId : null;
}
