import { FeedbackRequest } from '@busward/shared';
import { describe, expect, it } from 'vitest';
import { createFeedbackMemory, memoryFeedbackStorage } from '../today/feedback';
import { createFeedbackActionHandler, feedbackFrom, leaveNowActions } from './feedback-action';
import {
  createMissedActionHandler,
  MISSED_ACTION,
  missedButtonContent,
  type ResponseLike,
} from './missed-action';

// CLAUDE.md §2.4 item 12, DESIGN.md: "Was this alert right?" as a notification action. The
// student is at the stop: the answer is sent and the trip opens, where "I missed it" re-plans.

const PLAN = '7f1c2a9e-4b3d-4c5e-8f6a-1b2c3d4e5f60';
const OLDER = '9e2d4c1b-7a6f-4b3e-8c2d-1f0e9d8c7b33';

const response = (
  over: { action?: string; data?: unknown; id?: string; date?: number } = {},
): ResponseLike => ({
  actionIdentifier: over.action ?? 'bus_full',
  notification: {
    date: over.date ?? 1_764_597_600_000,
    request: {
      identifier: over.id ?? 'notification-1',
      content: { data: 'data' in over ? over.data : { plan_id: PLAN, kind: 'leave_now' } },
    },
  },
});

const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(over: { demoActive?: boolean; send?: () => Promise<unknown> } = {}) {
  const calls = {
    sent: [] as FeedbackRequest[],
    answered: [] as string[],
    opened: [] as string[],
    failed: 0,
  };
  const handle = createFeedbackActionHandler({
    demoActive: () => over.demoActive ?? false,
    send: (answer) => {
      calls.sent.push(answer);
      return over.send?.() ?? Promise.resolve();
    },
    answered: (id) => Promise.resolve(calls.answered.push(id)),
    open: (id) => calls.opened.push(id),
    failed: () => {
      calls.failed += 1;
    },
  });
  return { handle, calls };
}

describe('the leave-now buttons', () => {
  it('are "I missed it" first, then the two answers known at the stop', () => {
    expect(leaveNowActions()).toEqual([
      { identifier: MISSED_ACTION, buttonTitle: 'I missed it' },
      { identifier: 'bus_full', buttonTitle: 'Bus was full' },
      { identifier: 'bus_never_came', buttonTitle: 'Bus never came' },
    ]);
  });

  it('are at most three, the most Android shows', () => {
    expect(leaveNowActions().length).toBeLessThanOrEqual(3);
  });
});

describe('feedbackFrom', () => {
  it.each(['bus_full', 'bus_never_came'] as const)('reads %s for the plan', (verdict) => {
    const tap = feedbackFrom(response({ action: verdict }));
    expect(tap).toEqual({ answer: { plan_id: PLAN, verdict }, demo: false });
    // What the server accepts (a strict schema: nothing extra).
    expect(FeedbackRequest.safeParse(tap?.answer).success).toBe(true);
  });

  it.each([
    ['a plain tap', { action: 'expo.modules.notifications.actions.DEFAULT' }],
    ['"I missed it"', { action: MISSED_ACTION }],
    ['a verdict without a button', { action: 'right' }],
    ['an unknown action', { action: 'Bus_Full' }],
    ['no data', { data: undefined }],
    ['data that is not an object', { data: PLAN }],
    ['no plan id', { data: { kind: 'leave_now' } }],
    ['a plan id that is not a uuid', { data: { plan_id: `${PLAN}/../../devices/me` } }],
    ['a demo mark that is not true', { data: { plan_id: PLAN, demo: 'no' } }],
  ])('ignores %s', (_, over) => {
    expect(feedbackFrom(response(over))).toBeNull();
  });
});

describe('createFeedbackActionHandler', () => {
  it('sends the verdict, marks the plan answered and opens the trip', async () => {
    const { handle, calls } = setup();
    handle(response({ action: 'bus_never_came' }));
    await flush();
    expect(calls).toEqual({
      sent: [{ plan_id: PLAN, verdict: 'bus_never_came' }],
      answered: [PLAN],
      opened: [PLAN],
      failed: 0,
    });
  });

  it('opens the trip without waiting for the server', () => {
    const { handle, calls } = setup({ send: () => new Promise(() => undefined) });
    handle(response());
    expect(calls.opened).toEqual([PLAN]);
    expect(calls.answered).toEqual([]);
  });

  it('a failed send opens the trip but leaves the plan unanswered, and is not retried', async () => {
    const { handle, calls } = setup({ send: () => Promise.reject(new Error('offline')) });
    handle(response());
    await flush();
    handle(response());
    await flush();
    expect(calls).toMatchObject({ opened: [PLAN], answered: [], failed: 1 });
    expect(calls.sent).toHaveLength(1);
  });

  it('acts once when the same response arrives twice (cold start read and listener)', async () => {
    const { handle, calls } = setup();
    handle(response());
    handle(response());
    await flush();
    expect(calls.sent).toHaveLength(1);
    expect(calls.opened).toHaveLength(1);
  });

  it('a different answer on the same notification is sent too (the server keeps the last)', async () => {
    const { handle, calls } = setup();
    handle(response({ action: 'bus_full' }));
    handle(response({ action: 'bus_never_came' }));
    await flush();
    expect(calls.sent.map((a) => a.verdict)).toEqual(['bus_full', 'bus_never_came']);
  });

  it('leaves "I missed it" to its own handler, and the other way round', async () => {
    const { handle, calls } = setup();
    const missed: string[] = [];
    const handleMissed = createMissedActionHandler({
      report: (id) => Promise.resolve(missed.push(id)),
      reported: () => undefined,
      failed: () => undefined,
    });
    for (const r of [response({ action: MISSED_ACTION }), response({ action: 'bus_full' })]) {
      handle(r);
      handleMissed(r);
    }
    await flush();
    expect(missed).toEqual([PLAN]);
    expect(calls.sent.map((a) => a.verdict)).toEqual(['bus_full']);
  });
});

describe('demo mode’s test alert (§12.1: the demo sends nothing to a server)', () => {
  const demoTap = response({ data: missedButtonContent(PLAN).data });

  it('is marked, so its buttons are told apart from a real alert’s', () => {
    expect(feedbackFrom(demoTap)?.demo).toBe(true);
  });

  it('works inside the demo, where the demo’s client answers', async () => {
    const { handle, calls } = setup({ demoActive: true });
    handle(demoTap);
    await flush();
    expect(calls.sent).toHaveLength(1);
    expect(calls.opened).toEqual([PLAN]);
  });

  it('does nothing once the demo has ended: its plan must never reach the server', async () => {
    const { handle, calls } = setup({ demoActive: false });
    handle(demoTap);
    await flush();
    expect(calls).toEqual({ sent: [], answered: [], opened: [], failed: 0 });
  });

  it('a real alert’s answer is not swallowed by the demo and counted as given', async () => {
    const { handle, calls } = setup({ demoActive: true });
    handle(response());
    await flush();
    expect(calls).toEqual({ sent: [], answered: [], opened: [], failed: 0 });
  });
});

describe('marking the plan answered from a cold start (today/feedback.ts)', () => {
  it('keeps the plans already stored, though the card has not read them yet', async () => {
    const storage = memoryFeedbackStorage(JSON.stringify([OLDER]));
    const memory = createFeedbackMemory(storage);
    await memory.rememberOnceLoaded(PLAN);
    expect(JSON.parse(storage.saved ?? '')).toEqual([OLDER, PLAN]);
    expect(memory.store.getState().handled).toEqual(new Set([OLDER, PLAN]));
  });

  it('writes nothing when the stored plans cannot be read, so they are not lost', async () => {
    const storage = memoryFeedbackStorage(JSON.stringify([OLDER]));
    const memory = createFeedbackMemory({
      ...storage,
      read: () => Promise.reject(new Error('keystore')),
      write: storage.write,
    });
    await memory.rememberOnceLoaded(PLAN);
    expect(JSON.parse(storage.saved ?? '')).toEqual([OLDER]);
    expect(memory.store.getState().handled).toBeNull();
  });
});
