import { createStore } from 'zustand/vanilla';
import type { PositionOutcome, PositionRequest } from '../api/position';
import { worthSending, type Fix } from './throttle';

// Sends the phone's position for the commute in its trip window (founder decision 2026-12-07).
// Everything here is in memory: the last point lives in a closure and is dropped by `forget`.
// Nothing is logged, stored or put in the query cache.

/** The server refuses a point more than 2 min old; one this old is not worth sending. */
export const MAX_FIX_AGE_MS = 60_000;
/** After a 429: wait this long, doubling on each further 429, up to the cap (§4.1 backoff). */
export const BACKOFF_FIRST_MS = 30_000;
export const BACKOFF_MAX_MS = 5 * 60_000;

export interface SenderDeps {
  send: (planId: string, body: PositionRequest) => Promise<PositionOutcome>;
  now: () => number;
  /** After the server accepted a point: refetch today, so a new leave time shows. */
  onAccepted: () => void;
}

export interface SenderState {
  /** Plans the server said to stop sending for (404, 409). Never sent to again this session. */
  readonly stopped: readonly string[];
}

export function createPositionSender(deps: SenderDeps) {
  const store = createStore<SenderState>()(() => ({ stopped: [] }));
  let sent: { planId: string; fix: Fix } | null = null;
  let triedAt: number | null = null;
  let inFlight = false;
  let backoffMs = 0;
  let waitUntil = 0;

  const isStopped = (planId: string) => store.getState().stopped.includes(planId);

  return {
    store,
    isStopped,

    /** Offer a new position for `planId`; sends it if the rules allow. Never throws. */
    async offer(planId: string, fix: Fix): Promise<PositionOutcome | 'skipped'> {
      const now = deps.now();
      if (inFlight || isStopped(planId) || now < waitUntil) return 'skipped';
      if (now - fix.at > MAX_FIX_AGE_MS) return 'skipped';
      const last = sent?.planId === planId ? sent.fix : null;
      if (!worthSending(fix, last, triedAt, now)) return 'skipped';

      inFlight = true;
      triedAt = now;
      let outcome: PositionOutcome;
      try {
        outcome = await deps.send(planId, {
          lat: fix.lat,
          lon: fix.lon,
          accuracy_m: fix.accuracyM,
          recorded_at: new Date(fix.at).toISOString(),
        });
      } catch {
        // sendPosition throws only on a bug; treat it as a failed try, never as a crash.
        outcome = 'failed';
      } finally {
        inFlight = false;
      }

      switch (outcome) {
        case 'accepted':
          sent = { planId, fix };
          backoffMs = 0;
          deps.onAccepted();
          break;
        case 'stop':
          if (sent?.planId === planId) sent = null;
          store.setState((st) => ({ stopped: [...st.stopped, planId] }));
          break;
        case 'rate_limited':
          backoffMs = Math.min(Math.max(backoffMs * 2, BACKOFF_FIRST_MS), BACKOFF_MAX_MS);
          waitUntil = deps.now() + backoffMs;
          break;
        case 'rejected':
        case 'failed':
          // Try again with a later point, no sooner than the usual 15 s.
          break;
      }
      return outcome;
    },

    /** Drop the last point from memory (sending stopped: app backgrounded, window over, off). */
    forget(): void {
      sent = null;
    },
  };
}

export type PositionSender = ReturnType<typeof createPositionSender>;
