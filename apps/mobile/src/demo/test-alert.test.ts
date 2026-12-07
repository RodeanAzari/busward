import { describe, expect, it, vi } from 'vitest';
import { afterAsk, afterPress, fireTestAlert } from './test-alert';
import { HEADS_UP, LEAVE_NOW } from './fixtures';
import { PLAN_ID } from '../today/fixtures';

const HOUR = 3_600_000;

describe('test alert permission steps', () => {
  it('sends at once when allowed, explains before the first prompt, never re-asks after a no', () => {
    expect(afterPress('granted')).toBe('send');
    expect(afterPress('undetermined')).toBe('explain');
    expect(afterPress('denied')).toBe('show');
    expect(afterAsk('granted')).toBe('send');
    expect(afterAsk('denied')).toBe('show');
    expect(afterAsk('undetermined')).toBe('show');
  });
});

describe('fireTestAlert', () => {
  const deps = (notify = vi.fn(() => Promise.resolve())) => ({
    message: LEAVE_NOW,
    jumpTo: vi.fn(() => Promise.resolve(2 * HOUR)),
    notify,
  });

  it('moves the demo to the alert, then sends its text with the new times', async () => {
    const d = deps();
    const result = await fireTestAlert(d, true);
    expect(d.jumpTo).toHaveBeenCalledWith(LEAVE_NOW.at);
    expect(result?.outcome).toBe('sent');
    expect(result?.text.body).toContain('backup 10:55 (on time)');
    expect(d.notify).toHaveBeenCalledWith(result?.text, { planId: PLAN_ID });
  });

  it('carries "I missed it" for the recorded commute only when the recorded push did (§5.3)', async () => {
    // The leave-now had the button: a tap must report the commute the demo shows.
    const d = deps();
    await fireTestAlert(d, true);
    expect(d.notify).toHaveBeenCalledWith(expect.anything(), { planId: LEAVE_NOW.plan_id });
    // A heads-up had none: the student was not told to leave, so nothing to have missed.
    const h = { ...deps(), message: HEADS_UP };
    await fireTestAlert(h, true);
    expect(h.notify).toHaveBeenCalledWith(expect.anything(), null);
  });

  it('only shows the text when notifications are not allowed', async () => {
    const d = deps();
    const result = await fireTestAlert(d, false);
    expect(result?.outcome).toBe('shown');
    expect(result?.text.title).toBe('Leave now');
    expect(d.notify).not.toHaveBeenCalled();
  });

  it('still shows the text when the notification fails', async () => {
    const d = deps(vi.fn(() => Promise.reject(new Error('no channel'))));
    expect((await fireTestAlert(d, true))?.outcome).toBe('failed');
  });

  it('does nothing once the demo has ended', async () => {
    const d = { ...deps(), jumpTo: vi.fn(() => Promise.resolve(null)) };
    expect(await fireTestAlert(d, true)).toBeNull();
    expect(d.notify).not.toHaveBeenCalled();
  });
});
