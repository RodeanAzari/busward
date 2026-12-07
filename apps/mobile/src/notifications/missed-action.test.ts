import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  createMissedActionHandler,
  LEAVE_NOW_CATEGORY,
  MISSED_ACTION,
  missedButtonContent,
  missedPlanFrom,
  type ResponseLike,
} from './missed-action';

// CLAUDE.md §2.4 #3 and §5.3: "I missed it" on the leave-now notification promotes the backup,
// once. §10.2: a notification response is untrusted input, so only the known action on a
// well-formed plan id does anything.

const PLAN = '7f1c2a9e-4b3d-4c5e-8f6a-1b2c3d4e5f60';
const DEFAULT_TAP = 'expo.modules.notifications.actions.DEFAULT';

const response = (
  over: { action?: string; data?: unknown; id?: string; date?: number } = {},
): ResponseLike => ({
  actionIdentifier: over.action ?? MISSED_ACTION,
  notification: {
    date: over.date ?? 1_764_597_600_000,
    request: {
      identifier: over.id ?? 'notification-1',
      content: { data: 'data' in over ? over.data : { plan_id: PLAN, kind: 'leave_now' } },
    },
  },
});

const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(report: (id: string) => Promise<unknown> = () => Promise.resolve({})) {
  const calls = { report: [] as string[], reported: [] as string[], failed: [] as string[] };
  const handle = createMissedActionHandler({
    report: (id) => {
      calls.report.push(id);
      return report(id);
    },
    reported: (id) => calls.reported.push(id),
    failed: (id) => calls.failed.push(id),
  });
  return { handle, calls };
}

describe('the category matches the server', () => {
  it('uses the category id the server puts on leave-now pushes', () => {
    const notifier = readFileSync(
      new URL('../../../server/src/notify/notifier.ts', import.meta.url),
      'utf8',
    );
    expect(/export const LEAVE_NOW_CATEGORY = '([^']+)'/.exec(notifier)?.[1]).toBe(
      LEAVE_NOW_CATEGORY,
    );
    // expo-notifications: ':' and '-' in a category id may stop it working.
    expect(LEAVE_NOW_CATEGORY).not.toMatch(/[:-]/);
  });
});

describe('missedPlanFrom', () => {
  it('reads the plan id from "I missed it"', () => {
    expect(missedPlanFrom(response())).toBe(PLAN);
  });

  it.each([
    ['a plain tap on the notification', { action: DEFAULT_TAP }],
    ['an unknown action', { action: 'skip' }],
    ['an action differing only in case', { action: 'Missed' }],
    ['no data', { data: undefined }],
    ['data that is not an object', { data: PLAN }],
    ['no plan id', { data: { kind: 'leave_now' } }],
    ['a plan id that is not a string', { data: { plan_id: 42 } }],
    ['a plan id that is not a uuid', { data: { plan_id: 'abc' } }],
    ['a path in the plan id', { data: { plan_id: `${PLAN}/../../devices/me` } }],
    ['an empty plan id', { data: { plan_id: '' } }],
  ])('ignores %s', (_, over) => {
    expect(missedPlanFrom(response(over))).toBeNull();
  });
});

describe('createMissedActionHandler', () => {
  it('reports the plan missed, then shows the re-plan', async () => {
    const { handle, calls } = setup();
    handle(response());
    await flush();
    expect(calls).toEqual({ report: [PLAN], reported: [PLAN], failed: [] });
  });

  it('acts once when the same response arrives twice (cold start read and listener)', async () => {
    const { handle, calls } = setup();
    handle(response());
    handle(response());
    await flush();
    handle(response());
    await flush();
    expect(calls.report).toEqual([PLAN]);
    expect(calls.reported).toEqual([PLAN]);
  });

  it('acts on a later leave-now for the same plan (a new notification)', async () => {
    const { handle, calls } = setup();
    handle(response());
    handle(response({ id: 'notification-2', date: 1_764_597_900_000 }));
    await flush();
    expect(calls.report).toEqual([PLAN, PLAN]);
  });

  it('does nothing for an invalid response', async () => {
    const { handle, calls } = setup();
    handle(response({ action: DEFAULT_TAP }));
    handle(response({ data: { plan_id: 'not-a-uuid' } }));
    await flush();
    expect(calls).toEqual({ report: [], reported: [], failed: [] });
  });

  it('an invalid response does not use up the real one', async () => {
    const { handle, calls } = setup();
    handle(response({ action: DEFAULT_TAP }));
    handle(response());
    await flush();
    expect(calls.report).toEqual([PLAN]);
  });

  it('a failed report goes to the trip, not the re-plan, and is not retried by itself', async () => {
    const report = vi.fn(() => Promise.reject(new Error('offline')));
    const { handle, calls } = setup(report);
    handle(response());
    await flush();
    handle(response());
    await flush();
    expect(calls).toEqual({ report: [PLAN], reported: [], failed: [PLAN] });
  });
});

// Demo mode's local test alert gets the button from missedButtonContent: tapping it must reach
// the same handler, with the plan id the demo sent.
describe('missedButtonContent (a local alert with the button)', () => {
  it('names the registered category and puts the plan where the handler reads it', () => {
    const content = missedButtonContent(PLAN);
    expect(content.categoryIdentifier).toBe(LEAVE_NOW_CATEGORY);
    expect(missedPlanFrom(response({ data: content.data }))).toBe(PLAN);
  });
});
