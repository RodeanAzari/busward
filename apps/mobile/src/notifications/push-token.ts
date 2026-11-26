import type { Permission } from './setup';

// Keeping the server's copy of this phone's Expo push token current. Onboarding step 4 sends it
// once; a launch with alerts already allowed, or a new device after a 401 (api/client.ts), sends
// it again so the server can still push. The platform calls are injected (wired in
// api/instance.ts), so all of this runs under test.

/**
 * A token the server accepted, and which device it went to. `device` is the device secret read
 * just before the call (null if there was none). It is held in memory for this session only,
 * as the API client already holds it, and never logged.
 */
export type SentToken = { readonly token: string; readonly device: string | null };

/** Send unless this session already sent this same token for this same device. */
export function shouldSendToken(current: SentToken, last: SentToken | null): boolean {
  return last === null || last.token !== current.token || last.device !== current.device;
}

export interface PushTokenDeps {
  /** The stored device secret, or null; reading it never registers a device. */
  device(): Promise<string | null>;
  /** The current answer; must not prompt. */
  permission(): Promise<Permission>;
  projectId(): string | null;
  expoToken(projectId: string): Promise<string>;
  put(token: string): Promise<void>;
  /** Development warnings only; given no token, secret or error detail beyond a name. */
  warn(message: string): void;
}

/**
 * What a refresh did. Its checks run in this order, so each costs nothing an earlier one ruled
 * out: no device secret (nothing else is read, so opening the app never registers a device), alerts
 * not allowed (a refresh never prompts), no EAS project ID (H3: no token exists), then the token.
 */
export type RefreshOutcome =
  'no-device' | 'not-granted' | 'no-project' | 'sent' | 'unchanged' | 'failed';

export interface PushTokenSync {
  /**
   * At launch and after the device is replaced. Never prompts, never registers a device, never
   * throws: a failure is warned about and the next launch tries again.
   */
  refresh(): Promise<RefreshOutcome>;
  /**
   * Onboarding step 4, just after the student allowed alerts. Throws on failure so the screen
   * can offer "Try again". `unavailable` means the build has no EAS project ID.
   */
  register(): Promise<'registered' | 'unavailable'>;
}

/** Name only: an error message could carry a URL or a body. */
function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

export function createPushTokenSync(deps: PushTokenDeps): PushTokenSync {
  let last: SentToken | null = null;
  let warnedNoProject = false;
  // One run at a time: a launch refresh and a device replacement can overlap, and two runs
  // reading `last` together would both send.
  let queue: Promise<unknown> = Promise.resolve();

  function serial<T>(run: () => Promise<T>): Promise<T> {
    const next = queue.then(run);
    queue = next.catch(() => undefined);
    return next;
  }

  function noProject(): void {
    if (warnedNoProject) return;
    warnedNoProject = true;
    deps.warn('No EAS project ID: push token not sent');
  }

  /** Get the token, then send it unless this session already did, for this device. */
  async function sendIfChanged(
    projectId: string,
    device: string | null,
  ): Promise<'sent' | 'unchanged'> {
    const current = { token: await deps.expoToken(projectId), device };
    if (!shouldSendToken(current, last)) return 'unchanged';
    await deps.put(current.token);
    last = current;
    return 'sent';
  }

  return {
    refresh: () =>
      serial(async () => {
        try {
          const device = await deps.device();
          if (device === null) return 'no-device';
          if ((await deps.permission()) !== 'granted') return 'not-granted';
          const projectId = deps.projectId();
          if (projectId === null) {
            noProject();
            return 'no-project';
          }
          return await sendIfChanged(projectId, device);
        } catch (error) {
          deps.warn(`Push token refresh failed: ${errorName(error)}`);
          return 'failed';
        }
      }),
    register: () =>
      serial(async () => {
        const projectId = deps.projectId();
        if (projectId === null) {
          noProject();
          return 'unavailable';
        }
        await sendIfChanged(projectId, await deps.device());
        return 'registered';
      }),
  };
}
