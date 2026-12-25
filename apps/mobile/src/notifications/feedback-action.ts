import type { FeedbackRequest } from '@busward/shared';
import { z } from 'zod';
import { strings } from '../strings';
import { createOnce, MISSED_ACTION, type ResponseLike } from './missed-action';

// "Was this alert right?" as buttons on the leave-now notification (CLAUDE.md §2.4 item 12), next
// to "I missed it": the two answers a student already knows at the stop. The others are asked on
// Today once the trip is over (today/FeedbackPrompt.tsx). A response is untrusted input (§10.2).

/** The verdicts with a button; each action's identifier is the verdict the server takes. */
const VERDICT_ACTIONS = [
  'bus_full',
  'bus_never_came',
] as const satisfies readonly FeedbackRequest['verdict'][];

const Action = z.enum(VERDICT_ACTIONS);

/** The leave-now category's buttons, in order. Android shows at most three. */
export function leaveNowActions(): { identifier: string; buttonTitle: string }[] {
  const s = strings.notifications.actions;
  return [
    { identifier: MISSED_ACTION, buttonTitle: s.missed },
    ...VERDICT_ACTIONS.map((v) => ({ identifier: v, buttonTitle: s[v] })),
  ];
}

/** `demo` is set only by demo mode's test alert (missedButtonContent). */
const Data = z.looseObject({ plan_id: z.uuid(), demo: z.literal(true).optional() });

export interface FeedbackTap {
  answer: FeedbackRequest;
  demo: boolean;
}

/** The answer a response gives, or null when it is not a valid tap on one of these buttons. */
export function feedbackFrom(response: ResponseLike): FeedbackTap | null {
  const verdict = Action.safeParse(response.actionIdentifier);
  const data = Data.safeParse(response.notification.request.content.data);
  if (!verdict.success || !data.success) return null;
  return {
    answer: { plan_id: data.data.plan_id, verdict: verdict.data },
    demo: data.data.demo === true,
  };
}

export interface FeedbackActionDeps {
  /** Whether the app is in the demo now: `send` then goes to the demo's client. */
  demoActive(): boolean;
  /** POST /v1/feedback. */
  send(answer: FeedbackRequest): Promise<unknown>;
  /** The server has the answer: Today's card must not ask about this plan. */
  answered(planId: string): Promise<unknown>;
  /** Show the trip, whose "I missed it" can still re-plan. */
  open(planId: string): void;
  failed(error: unknown): void;
}

/**
 * Handler for every notification response; each is handled once. The trip opens at once, not
 * after the send: a student whose bus did not take them needs the next one, and may be offline.
 * A failed send leaves the plan unanswered, so Today's card asks about it later.
 *
 * The demo's alert can outlive the demo (it is in memory only), and a real one can arrive during
 * it. Either would send the answer to the wrong side, so both do nothing.
 */
export function createFeedbackActionHandler(deps: FeedbackActionDeps) {
  const firstTime = createOnce();
  return (response: ResponseLike): void => {
    const tap = feedbackFrom(response);
    if (tap === null || !firstTime(response)) return;
    if (tap.demo !== deps.demoActive()) return;
    const { answer } = tap;
    deps.open(answer.plan_id);
    deps
      .send(answer)
      .then(() => deps.answered(answer.plan_id))
      .catch((error: unknown) => {
        deps.failed(error);
      });
  };
}
