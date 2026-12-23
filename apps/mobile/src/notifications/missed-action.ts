import { z } from 'zod';

// "I missed it" on the leave-now notification and on an update that replaces it (CLAUDE.md §2.4
// #3, §5.3). The category and action are registered in native.ts; this file decides what a tap
// on the action does. A notification response is untrusted input (§10.2): anything but a known
// action on a well-formed plan id is ignored, and one response is acted on at most once.

/**
 * Must match the server's LEAVE_NOW_CATEGORY (apps/server/src/notify/notifier.ts). No `:` or
 * `-`: expo-notifications warns that categories with them may not work.
 */
export const LEAVE_NOW_CATEGORY = 'leave_now';
export const MISSED_ACTION = 'missed';

/** The parts of an expo-notifications NotificationResponse this reads. */
export interface ResponseLike {
  actionIdentifier: string;
  notification: { date: number; request: { identifier: string; content: { data?: unknown } } };
}

const Data = z.looseObject({ plan_id: z.uuid() });

/**
 * What demo mode's test alert needs for its buttons to work like the server's push: the
 * category, and the plan id in data where `missedPlanFrom` reads it. `demo` marks it as the
 * demo's, so its feedback buttons never reach the server (feedback-action.ts).
 */
export function missedButtonContent(planId: string) {
  return { categoryIdentifier: LEAVE_NOW_CATEGORY, data: { plan_id: planId, demo: true } };
}

/** The plan to report as missed, or null when the response is not a valid "I missed it". */
export function missedPlanFrom(response: ResponseLike): string | null {
  if (response.actionIdentifier !== MISSED_ACTION) return null;
  const data = Data.safeParse(response.notification.request.content.data);
  return data.success ? data.data.plan_id : null;
}

export interface MissedActionDeps {
  /** POST /v1/plans/:id/missed. */
  report(planId: string): Promise<unknown>;
  /** The server re-planned: show the result (the missed screen). */
  reported(planId: string): void;
  /** The report failed: show the trip, whose own "I missed it" button can try again. */
  failed(planId: string, error: unknown): void;
}

/**
 * True the first time a response is seen, false after. The same response can arrive twice (read
 * back at a cold start, and through the listener): keyed on the notification's id and delivery
 * time plus the action.
 */
export function createOnce(): (response: ResponseLike) => boolean {
  const handled = new Set<string>();
  return (response) => {
    const n = response.notification;
    const key = `${n.request.identifier}|${String(n.date)}|${response.actionIdentifier}`;
    if (handled.has(key)) return false;
    handled.add(key);
    return true;
  };
}

/**
 * Returns the handler for both a response received while running and the one a cold start
 * reads back; each response is handled once.
 */
export function createMissedActionHandler(deps: MissedActionDeps) {
  const firstTime = createOnce();
  return (response: ResponseLike): void => {
    const planId = missedPlanFrom(response);
    if (planId === null || !firstTime(response)) return;
    deps.report(planId).then(
      () => {
        deps.reported(planId);
      },
      (error: unknown) => {
        deps.failed(planId, error);
      },
    );
  };
}
