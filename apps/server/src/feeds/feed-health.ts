// Feed health for the external uptime monitor (CLAUDE.md §5.5; DECISIONS 2026-12-08). We have
// no paging service: GET /v1/health/feeds answers 503 when a feed needs a person, the founders'
// uptime monitor alerts on that, and every change of state is logged once (error going bad,
// info otherwise) so Fly's logs show when and why.

import {
  TRANSIT_TZ,
  type Clock,
  type FeedHealthResponse,
  type RealtimeFeedCheck,
  type StaticFeedCheck,
} from '@busward/shared';

/** §5.5 "feed down > 15 min". Merely stale (> 120 s) is handled by the engine, not paged. */
export const REALTIME_DOWN_AFTER_SECONDS = 15 * 60;
/** After boot, no feed yet is "starting" for this long before it counts as down. */
export const STARTUP_GRACE_SECONDS = 15 * 60;
/**
 * Toronto wall-clock hours in which a silent real-time feed is not an outage. LTC runs no bus
 * between 02:03 and 05:26 (static zip 2026-11-29); whether its header keeps advancing then is
 * not known (captures stop at 01:15), so assume it may not. Configurable (FEED_QUIET_HOURS).
 */
export const DEFAULT_QUIET_HOURS = '02:00-05:30';

export interface QuietWindow {
  start: Temporal.PlainTime;
  /** Exclusive. Before `start` means the window wraps midnight. */
  end: Temporal.PlainTime;
}

const WINDOW = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/;

/** "HH:MM-HH:MM" (Toronto time, may wrap midnight) or "off" (null). Throws on anything else. */
export function parseQuietWindow(text: string): QuietWindow | null {
  if (text === 'off') return null;
  const m = WINDOW.exec(text);
  if (m === null) throw new Error('quiet hours must be "HH:MM-HH:MM" or "off"');
  const start = new Temporal.PlainTime(Number(m[1]), Number(m[2]));
  const end = new Temporal.PlainTime(Number(m[3]), Number(m[4]));
  if (Temporal.PlainTime.compare(start, end) === 0) throw new Error('quiet hours are empty');
  return { start, end };
}

export function inQuietWindow(at: Temporal.Instant, w: QuietWindow): boolean {
  const t = at.toZonedDateTimeISO(TRANSIT_TZ).toPlainTime();
  const afterStart = Temporal.PlainTime.compare(t, w.start) >= 0;
  const beforeEnd = Temporal.PlainTime.compare(t, w.end) < 0;
  return Temporal.PlainTime.compare(w.start, w.end) < 0
    ? afterStart && beforeEnd
    : afterStart || beforeEnd;
}

export interface FeedHealthInput {
  now: Temporal.Instant;
  /** When this process started. */
  startedAt: Temporal.Instant;
  /** Whether this process polls LTC; one that does not cannot vouch for the feed. */
  polling: boolean;
  /** Seconds since the latest Trip Updates header time; null if none received. */
  realtimeAgeSeconds: number | null;
  quiet: QuietWindow | null;
  /** Outcome of the latest static refresh that finished since boot; null if none has. */
  lastStaticRefresh: 'ok' | 'invalid' | null;
  /** Whether a loaded static version covers today; null if that could not be read. */
  staticCoversToday: boolean | null;
}

function realtimeCheck(i: FeedHealthInput): RealtimeFeedCheck {
  if (!i.polling) return 'not_polling';
  if (i.realtimeAgeSeconds !== null && i.realtimeAgeSeconds <= REALTIME_DOWN_AFTER_SECONDS) {
    return 'ok';
  }
  if (i.quiet !== null && inQuietWindow(i.now, i.quiet)) return 'quiet';
  if (
    i.realtimeAgeSeconds === null &&
    i.now.since(i.startedAt).total('seconds') <= STARTUP_GRACE_SECONDS
  ) {
    return 'starting';
  }
  return 'down';
}

function staticCheck(i: FeedHealthInput): StaticFeedCheck {
  // Not covering today breaks alerts now, so it outranks a failed refresh.
  if (i.staticCoversToday === null) return 'unknown';
  if (!i.staticCoversToday) return 'not_covering_today';
  if (i.lastStaticRefresh === 'invalid') return 'invalid';
  return 'ok';
}

const HEALTHY_REALTIME: readonly RealtimeFeedCheck[] = ['ok', 'starting', 'quiet'];

export function evaluateFeedHealth(i: FeedHealthInput): FeedHealthResponse {
  const realtime = realtimeCheck(i);
  const stat = staticCheck(i);
  const ok = HEALTHY_REALTIME.includes(realtime) && stat === 'ok';
  return { status: ok ? 'ok' : 'unhealthy', realtime, static: stat };
}

export interface FeedHealthLog {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface FeedHealthDeps {
  clock: Clock;
  startedAt: Temporal.Instant;
  polling: boolean;
  realtimeAgeSeconds: () => number | null;
  /** Resolves whether a loaded static version covers today; may throw. */
  staticCoversToday: () => Promise<boolean>;
  quiet: QuietWindow | null;
  log: FeedHealthLog;
}

export interface FeedHealth {
  /** Evaluate now, logging any change of state once. */
  check(): Promise<FeedHealthResponse>;
  /** Called after each static refresh that returned a result (not one that threw). */
  recordStaticRefresh(result: 'ok' | 'invalid'): void;
}

export function createFeedHealth(deps: FeedHealthDeps): FeedHealth {
  let lastStaticRefresh: 'ok' | 'invalid' | null = null;
  let prevRealtime: RealtimeFeedCheck | null = null;
  let prevStatic: StaticFeedCheck | null = null;

  function report(
    check: 'realtime' | 'static',
    from: string | null,
    to: string,
    healthy: boolean,
    extra: object,
  ): void {
    if (from === to || (from === null && healthy)) return;
    const obj = { check, from, to, ...extra };
    if (healthy) deps.log.info(obj, `${check} feed check: ${to}`);
    else deps.log.error(obj, `${check} feed unhealthy: ${to}`);
  }

  return {
    async check() {
      let staticCoversToday: boolean | null = null;
      try {
        staticCoversToday = await deps.staticCoversToday();
      } catch (err) {
        deps.log.warn({ err }, 'feed health: static version lookup failed');
      }
      const realtimeAgeSeconds = deps.realtimeAgeSeconds();
      const result = evaluateFeedHealth({
        now: deps.clock(),
        startedAt: deps.startedAt,
        polling: deps.polling,
        realtimeAgeSeconds,
        quiet: deps.quiet,
        lastStaticRefresh,
        staticCoversToday,
      });
      report(
        'realtime',
        prevRealtime,
        result.realtime,
        HEALTHY_REALTIME.includes(result.realtime),
        {
          ageSeconds: realtimeAgeSeconds,
        },
      );
      report('static', prevStatic, result.static, result.static === 'ok', {});
      prevRealtime = result.realtime;
      prevStatic = result.static;
      return result;
    },
    recordStaticRefresh(result) {
      lastStaticRefresh = result;
    },
  };
}
