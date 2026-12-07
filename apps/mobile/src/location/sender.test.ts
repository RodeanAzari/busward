import { describe, expect, it, vi } from 'vitest';
import type { PositionOutcome, PositionRequest } from '../api/position';
import { BACKOFF_FIRST_MS, BACKOFF_MAX_MS, createPositionSender } from './sender';
import type { Fix } from './throttle';

// The server's answers (founder decision 2026-12-07 contract): 204 accepted; 404 / 409 mean
// the plan is gone or outside its trip window, so stop for that plan; 429 means back off.

const PLAN = '0d1f6a6e-8c43-4f43-9b5a-2b6c2a9c3e11';
const OTHER = '9e0b7d3e-6c2f-4a8e-8d1b-3e4f5a6b7c33';
const T0 = Date.parse('2026-12-07T13:30:00Z');

/** A sender over a fake server answering from `answers` in turn, and a clock tests move. */
function setup(answers: PositionOutcome[] = []) {
  const clock = { now: T0 };
  const sent: { planId: string; body: PositionRequest }[] = [];
  const onAccepted = vi.fn();
  const sender = createPositionSender({
    send: (planId, body) => {
      sent.push({ planId, body });
      return Promise.resolve(answers.shift() ?? 'accepted');
    },
    now: () => clock.now,
    onAccepted,
  });
  /** A fresh fix taken now, `metres` north of a fixed point (so each call can move). */
  const fixAt = (metres = 0): Fix => ({
    lat: 43.0096 + metres / 111_195,
    lon: -81.2737,
    accuracyM: 12,
    at: clock.now,
  });
  const tick = (ms: number) => {
    clock.now += ms;
  };
  return { sender, sent, onAccepted, fixAt, tick, clock };
}

describe('createPositionSender', () => {
  it('sends the body the API expects and refetches today after a 2xx', async () => {
    const { sender, sent, onAccepted, fixAt } = setup();
    expect(await sender.offer(PLAN, fixAt())).toBe('accepted');
    expect(sent).toEqual([
      {
        planId: PLAN,
        body: {
          lat: 43.0096,
          lon: -81.2737,
          accuracy_m: 12,
          recorded_at: '2026-12-07T13:30:00.000Z',
        },
      },
    ]);
    expect(onAccepted).toHaveBeenCalledTimes(1);
  });

  it('throttles: 15 s apart, then only after 25 m or 60 s', async () => {
    const { sender, sent, fixAt, tick } = setup();
    await sender.offer(PLAN, fixAt(0));
    tick(10_000);
    expect(await sender.offer(PLAN, fixAt(100))).toBe('skipped'); // too soon
    tick(5_000);
    expect(await sender.offer(PLAN, fixAt(10))).toBe('skipped'); // 15 s, but moved 10 m
    expect(await sender.offer(PLAN, fixAt(30))).toBe('accepted'); // moved 30 m
    tick(60_000);
    expect(await sender.offer(PLAN, fixAt(30))).toBe('accepted'); // still, a minute on
    expect(sent).toHaveLength(3);
  });

  it.each(['409 outside the trip window', '404 plan gone'])(
    'stops for the plan after a %s, and only for that plan',
    async () => {
      const { sender, sent, fixAt, tick, onAccepted } = setup(['stop']);
      expect(await sender.offer(PLAN, fixAt())).toBe('stop');
      expect(sender.isStopped(PLAN)).toBe(true);
      expect(sender.store.getState().stopped).toEqual([PLAN]);
      for (let i = 1; i <= 5; i++) {
        tick(120_000);
        expect(await sender.offer(PLAN, fixAt(i * 100))).toBe('skipped');
      }
      expect(await sender.offer(OTHER, fixAt())).toBe('accepted');
      expect(sent.map((s) => s.planId)).toEqual([PLAN, OTHER]);
      expect(onAccepted).toHaveBeenCalledTimes(1);
    },
  );

  it('backs off after a 429, doubling up to 5 min, and resets after a success', async () => {
    const { sender, sent, fixAt, tick } = setup([
      'rate_limited',
      'rate_limited',
      'rate_limited',
      'rate_limited',
      'rate_limited',
      'rate_limited',
      'accepted',
      'rate_limited',
    ]);
    // Each wait: send, then nothing until exactly the wait has passed.
    const waits = [30_000, 60_000, 120_000, 240_000, BACKOFF_MAX_MS, BACKOFF_MAX_MS];
    expect(waits[0]).toBe(BACKOFF_FIRST_MS);
    let moved = 0;
    for (const wait of waits) {
      expect(await sender.offer(PLAN, fixAt((moved += 100)))).toBe('rate_limited');
      tick(wait - 1);
      expect(await sender.offer(PLAN, fixAt((moved += 100)))).toBe('skipped');
      tick(1);
    }
    expect(await sender.offer(PLAN, fixAt((moved += 100)))).toBe('accepted');
    tick(15_000);
    expect(await sender.offer(PLAN, fixAt((moved += 100)))).toBe('rate_limited');
    tick(BACKOFF_FIRST_MS);
    // Back to the first wait after the success.
    expect(await sender.offer(PLAN, fixAt(moved + 100))).toBe('accepted');
    expect(sent).toHaveLength(waits.length + 3);
    expect(sender.isStopped(PLAN)).toBe(false);
  });

  it('after a failure or refusal tries again with a later point, no sooner than 15 s', async () => {
    const { sender, sent, fixAt, tick } = setup(['failed', 'rejected']);
    expect(await sender.offer(PLAN, fixAt())).toBe('failed');
    tick(14_999);
    expect(await sender.offer(PLAN, fixAt())).toBe('skipped');
    tick(1);
    expect(await sender.offer(PLAN, fixAt())).toBe('rejected');
    tick(15_000);
    expect(await sender.offer(PLAN, fixAt())).toBe('accepted');
    expect(sent).toHaveLength(3);
    expect(sender.isStopped(PLAN)).toBe(false);
  });

  it('never sends a point older than a minute (the server refuses ones over 2 min)', async () => {
    const { sender, sent, fixAt, tick } = setup();
    const old = fixAt();
    tick(60_001);
    expect(await sender.offer(PLAN, old)).toBe('skipped');
    expect(await sender.offer(PLAN, fixAt())).toBe('accepted');
    expect(sent).toHaveLength(1);
  });

  it('sends one point at a time', async () => {
    let release: (o: PositionOutcome) => void = () => undefined;
    const send = vi.fn(
      () =>
        new Promise<PositionOutcome>((r) => {
          release = r;
        }),
    );
    const sender = createPositionSender({ send, now: () => T0, onAccepted: () => undefined });
    const fix: Fix = { lat: 43, lon: -81, accuracyM: 5, at: T0 };
    const first = sender.offer(PLAN, fix);
    expect(await sender.offer(PLAN, fix)).toBe('skipped');
    expect(await sender.offer(OTHER, fix)).toBe('skipped');
    release('accepted');
    expect(await first).toBe('accepted');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('treats a thrown send as a failed try, never a crash', async () => {
    const sender = createPositionSender({
      send: () => Promise.reject(new Error('bug')),
      now: () => T0,
      onAccepted: () => undefined,
    });
    expect(await sender.offer(PLAN, { lat: 43, lon: -81, accuracyM: 5, at: T0 })).toBe('failed');
  });

  it('a new plan starts fresh: the last point of another plan does not hold it back', async () => {
    const { sender, sent, fixAt, tick } = setup();
    await sender.offer(PLAN, fixAt());
    tick(15_000);
    // Same place, 15 s later: held for PLAN, sent for a different plan.
    expect(await sender.offer(PLAN, fixAt())).toBe('skipped');
    expect(await sender.offer(OTHER, fixAt())).toBe('accepted');
    expect(sent).toHaveLength(2);
  });

  it('forget drops the last point, so the next one is sent as a first', async () => {
    const { sender, sent, fixAt, tick } = setup();
    await sender.offer(PLAN, fixAt());
    tick(15_000);
    expect(await sender.offer(PLAN, fixAt())).toBe('skipped');
    sender.forget();
    expect(await sender.offer(PLAN, fixAt())).toBe('accepted');
    expect(sent).toHaveLength(2);
  });
});
