// Real-time poller (CLAUDE.md §4.1, §5.5). One per system. Each feed (Trip Updates, Alerts)
// runs its own loop: every 30 s with conditional GETs, exponential backoff on errors (max
// 5 min), and the latest good feed kept in memory.

import type { Clock } from '@busward/shared';
import type { Fetcher } from './capture.ts';
import { readBodyCapped } from './read-capped.ts';
import { MIN_POLL_INTERVAL_MS } from './sources.ts';

export const MAX_BACKOFF_MS = 5 * 60_000;
const FETCH_TIMEOUT_MS = 15_000;
/**
 * Largest real-time body accepted (security review F3: the feeds are plain HTTP). The largest
 * of 3,484 captured snapshots (2026-11-24 to 2026-12-07) was a 2.77 MB Trip Updates; this
 * leaves about 6x room for a busier service day before a real feed would be refused.
 */
export const MAX_RT_BODY_BYTES = 16 * 1024 * 1024;
/** §4.1: a header timestamp older than this means the feed is stale. */
export const STALE_AFTER_SECONDS = 120;

export interface PollerLog {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

/** What every decoded feed carries. */
export interface PolledFeed {
  timestamp: Temporal.Instant;
  /** Entities dropped by validation. */
  rejected: number;
}

export interface PollerDeps<T extends PolledFeed> {
  /** For log messages, e.g. "trip updates". */
  name: string;
  url: string;
  /** Throws on a bad message. */
  decode: (bytes: Uint8Array) => T;
  fetcher: Fetcher;
  clock: Clock;
  userAgent: string;
  log: PollerLog;
  /** Called once per new feed (not on 304). A throw is logged; polling continues. */
  onFeed: (feed: T) => Promise<void>;
  /** Poll interval and backoff cap for a slower source (weather); default 30 s and 5 min. */
  delays?: PollDelays;
}

export interface PollDelays {
  intervalMs: number;
  maxBackoffMs: number;
}
const LTC_DELAYS: PollDelays = { intervalMs: MIN_POLL_INTERVAL_MS, maxBackoffMs: MAX_BACKOFF_MS };

export interface PollerState<T extends PolledFeed> {
  latest: T | null;
  etag: string | null;
  lastModified: string | null;
  consecutiveErrors: number;
}

export const initialPollerState = <T extends PolledFeed>(): PollerState<T> => ({
  latest: null,
  etag: null,
  lastModified: null,
  consecutiveErrors: 0,
});

/** Seconds since the latest feed's header timestamp; null when nothing has been received. */
export function feedAgeSeconds(state: PollerState<PolledFeed>, clock: Clock): number | null {
  if (state.latest === null) return null;
  return Math.max(0, Math.floor(clock().since(state.latest.timestamp).total('seconds')));
}

export function isStale(state: PollerState<PolledFeed>, clock: Clock): boolean {
  const age = feedAgeSeconds(state, clock);
  return age === null || age > STALE_AFTER_SECONDS;
}

/**
 * Delay before the next poll: the interval (30 s) normally, doubling per consecutive error up to
 * the cap (5 min).
 */
export function nextDelayMs(consecutiveErrors: number, delays: PollDelays = LTC_DELAYS): number {
  if (consecutiveErrors === 0) return delays.intervalMs;
  return Math.min(delays.maxBackoffMs, delays.intervalMs * 2 ** consecutiveErrors);
}

/** One poll. Mutates `state` and returns the delay before the next one. Never throws. */
export async function pollOnce<T extends PolledFeed>(
  state: PollerState<T>,
  deps: PollerDeps<T>,
): Promise<number> {
  const delay = (errors: number) => nextDelayMs(errors, deps.delays);
  const headers: Record<string, string> = { 'User-Agent': deps.userAgent };
  if (state.etag !== null) headers['If-None-Match'] = state.etag;
  if (state.lastModified !== null) headers['If-Modified-Since'] = state.lastModified;

  let feed: T;
  try {
    const res = await deps.fetcher(deps.url, {
      headers,
      // LTC's real-time feeds are plain HTTP: anyone on the path could redirect us to an address
      // inside our own network (security review F11). None of the feeds redirects (2026-12-25).
      redirect: 'error',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (res.status === 304) {
      state.consecutiveErrors = 0;
      return delay(0);
    }
    if (!res.ok) throw new Error(`HTTP ${String(res.status)}`);
    feed = deps.decode(await readBodyCapped(res, MAX_RT_BODY_BYTES));
    if (
      state.latest !== null &&
      Temporal.Instant.compare(feed.timestamp, state.latest.timestamp) <= 0
    ) {
      // Same or older snapshot (e.g. a cache without conditional GET support): nothing new.
      state.consecutiveErrors = 0;
      return delay(0);
    }
    state.etag = res.headers.get('etag');
    state.lastModified = res.headers.get('last-modified');
  } catch (err) {
    state.consecutiveErrors++;
    const retryInMs = delay(state.consecutiveErrors);
    deps.log.warn(
      { err, consecutiveErrors: state.consecutiveErrors, retryInMs },
      `${deps.name} poll failed`,
    );
    return retryInMs;
  }

  state.latest = feed;
  state.consecutiveErrors = 0;
  if (feed.rejected > 0) {
    deps.log.warn({ rejected: feed.rejected }, `${deps.name}: entities failed validation`);
  }
  try {
    await deps.onFeed(feed);
  } catch (err) {
    deps.log.warn({ err }, `${deps.name} handler failed`);
  }
  return delay(0);
}

/** Poll until `signal` aborts. */
export async function runPoller<T extends PolledFeed>(
  state: PollerState<T>,
  deps: PollerDeps<T>,
  signal: AbortSignal,
  sleep: (ms: number, signal: AbortSignal) => Promise<void>,
): Promise<void> {
  while (!signal.aborted) {
    const delay = await pollOnce(state, deps);
    await sleep(delay, signal);
  }
}
