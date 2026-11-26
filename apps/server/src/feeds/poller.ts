// Real-time poller (CLAUDE.md §4.1, §5.5). One per system. Fetches Trip Updates every 30 s
// with conditional GETs, backs off exponentially on errors (max 5 min), and keeps the latest
// good feed in memory. Vehicle Positions and Alerts join when their routes are built (M3).

import { decodeTripUpdates, type TripUpdatesFeed } from '@bustle/gtfs/rt';
import type { Clock } from '@bustle/shared';
import type { Fetcher } from './capture.ts';
import { LTC_FEEDS, MIN_POLL_INTERVAL_MS } from './sources.ts';

export const MAX_BACKOFF_MS = 5 * 60_000;
const FETCH_TIMEOUT_MS = 15_000;
/** §4.1: a header timestamp older than this means the feed is stale. */
export const STALE_AFTER_SECONDS = 120;

export interface PollerLog {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

export interface PollerDeps {
  fetcher: Fetcher;
  clock: Clock;
  userAgent: string;
  log: PollerLog;
  /** Called once per new feed (not on 304). A throw is logged; polling continues. */
  onTripUpdates: (feed: TripUpdatesFeed) => Promise<void>;
}

export interface PollerState {
  latest: TripUpdatesFeed | null;
  etag: string | null;
  lastModified: string | null;
  consecutiveErrors: number;
}

export const initialPollerState = (): PollerState => ({
  latest: null,
  etag: null,
  lastModified: null,
  consecutiveErrors: 0,
});

/** Seconds since the latest feed's header timestamp; null when nothing has been received. */
export function feedAgeSeconds(state: PollerState, clock: Clock): number | null {
  if (state.latest === null) return null;
  return Math.max(0, Math.floor(clock().since(state.latest.timestamp).total('seconds')));
}

export function isStale(state: PollerState, clock: Clock): boolean {
  const age = feedAgeSeconds(state, clock);
  return age === null || age > STALE_AFTER_SECONDS;
}

/** Delay before the next poll: 30 s normally, doubling per consecutive error up to 5 min. */
export function nextDelayMs(consecutiveErrors: number): number {
  if (consecutiveErrors === 0) return MIN_POLL_INTERVAL_MS;
  return Math.min(MAX_BACKOFF_MS, MIN_POLL_INTERVAL_MS * 2 ** consecutiveErrors);
}

/** One poll. Mutates `state` and returns the delay before the next one. Never throws. */
export async function pollOnce(state: PollerState, deps: PollerDeps): Promise<number> {
  const headers: Record<string, string> = { 'User-Agent': deps.userAgent };
  if (state.etag !== null) headers['If-None-Match'] = state.etag;
  if (state.lastModified !== null) headers['If-Modified-Since'] = state.lastModified;

  let feed: TripUpdatesFeed;
  try {
    const res = await deps.fetcher(LTC_FEEDS.tripUpdates, {
      headers,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (res.status === 304) {
      state.consecutiveErrors = 0;
      return nextDelayMs(0);
    }
    if (!res.ok) throw new Error(`HTTP ${String(res.status)}`);
    feed = decodeTripUpdates(new Uint8Array(await res.arrayBuffer()));
    if (
      state.latest !== null &&
      Temporal.Instant.compare(feed.timestamp, state.latest.timestamp) <= 0
    ) {
      // Same or older snapshot (e.g. a cache without conditional GET support): nothing new.
      state.consecutiveErrors = 0;
      return nextDelayMs(0);
    }
    state.etag = res.headers.get('etag');
    state.lastModified = res.headers.get('last-modified');
  } catch (err) {
    state.consecutiveErrors++;
    const delay = nextDelayMs(state.consecutiveErrors);
    deps.log.warn(
      { err, consecutiveErrors: state.consecutiveErrors, retryInMs: delay },
      'trip updates poll failed',
    );
    return delay;
  }

  state.latest = feed;
  state.consecutiveErrors = 0;
  if (feed.rejected > 0) {
    deps.log.warn({ rejected: feed.rejected }, 'trip updates: entities failed validation');
  }
  try {
    await deps.onTripUpdates(feed);
  } catch (err) {
    deps.log.warn({ err }, 'trip updates handler failed');
  }
  return nextDelayMs(0);
}

/** Poll until `signal` aborts. */
export async function runPoller(
  state: PollerState,
  deps: PollerDeps,
  signal: AbortSignal,
  sleep: (ms: number, signal: AbortSignal) => Promise<void>,
): Promise<void> {
  while (!signal.aborted) {
    const delay = await pollOnce(state, deps);
    await sleep(delay, signal);
  }
}
