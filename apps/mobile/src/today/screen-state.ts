import type { TodayResponse } from '@busward/shared';
import { ApiClientError } from '../api/errors';
import { transitToday } from '../class-entry/dates';
import { formatClock } from './time';

// Loading, error and offline for Today. The last answer stays in the in-memory query cache, so
// when a refresh fails the screen keeps showing it with the time it was fetched ("as of"). It is
// not kept across app restarts: that needs a storage dependency not yet approved (Q24).

export type TodayScreen =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly offline: boolean }
  | {
      readonly kind: 'ready';
      readonly today: TodayResponse;
      /** Set when the latest refresh failed: when the plan shown was fetched ("8:21"). */
      readonly asOf: string | null;
      readonly offline: boolean;
    };

export function isOffline(error: unknown): boolean {
  return error instanceof ApiClientError && (error.kind === 'network' || error.kind === 'timeout');
}

export function todayScreenState(input: {
  data: TodayResponse | undefined;
  error: unknown;
  /** When `data` was fetched, in ms (TanStack's dataUpdatedAt). */
  dataUpdatedAt: number;
  now: number;
}): TodayScreen {
  const { data, error, now } = input;
  const failed = error !== null && error !== undefined;
  // A plan for another day (the app was left open overnight) is never shown as today's.
  if (data !== undefined && data.date === transitToday(new Date(now))) {
    return {
      kind: 'ready',
      today: data,
      asOf: failed ? formatClock(input.dataUpdatedAt) : null,
      offline: failed && isOffline(error),
    };
  }
  if (failed) return { kind: 'error', offline: isOffline(error) };
  return { kind: 'loading' };
}
