import type { DemoMessage } from '@busward/shared';
import type { Permission } from '../notifications/setup';
import { demoAlertText, type AlertText } from './alert-text';

// "Send test alert now" in the demo (§12.1). Notification permission is asked for only here,
// after the screen says why (§8: ask when needed). Whatever the answer, the alert's text is
// also shown in the app, so a reviewer who declines still sees it (§12.0: works with every
// permission denied).

/** What pressing the button leads to: send at once, explain before the system prompt, or show in the app. */
export function afterPress(permission: Permission): 'send' | 'explain' | 'show' {
  if (permission === 'granted') return 'send';
  return permission === 'undetermined' ? 'explain' : 'show';
}

/** After the system prompt: send only if allowed. */
export function afterAsk(permission: Permission): 'send' | 'show' {
  return permission === 'granted' ? 'send' : 'show';
}

export type TestAlertOutcome = 'sent' | 'shown' | 'failed';

export interface TestAlertDeps {
  message: DemoMessage;
  /** demo-mode.ts `jumpTo`: makes the message's moment now; null if the demo has ended. */
  jumpTo(atIso: string): Promise<number | null>;
  /**
   * A local notification on the Leave alerts channel (notifications/native.ts), with the "I
   * missed it" button for `missed.planId` when not null.
   */
  notify(text: AlertText, missed: { planId: string } | null): Promise<void>;
}

/**
 * Move the demo to the moment the recorded alert was sent, then send that alert (or only show
 * it). The text is made with the new shift, so it matches the screens.
 */
export async function fireTestAlert(
  deps: TestAlertDeps,
  send: boolean,
): Promise<{ text: AlertText; outcome: TestAlertOutcome } | null> {
  const shiftMs = await deps.jumpTo(deps.message.at);
  if (shiftMs === null) return null;
  const text = demoAlertText(deps.message, shiftMs);
  if (!send) return { text, outcome: 'shown' };
  try {
    // The button only where the recorded push had it; it reports the recorded commute, which
    // the demo client knows, so a tap re-plans the demo's Today as the server would (§5.3).
    const m = deps.message;
    await deps.notify(text, m.missed_action ? { planId: m.plan_id } : null);
    return { text, outcome: 'sent' };
  } catch {
    // The text is still shown in the app; the screen says the notification did not go.
    return { text, outcome: 'failed' };
  }
}
