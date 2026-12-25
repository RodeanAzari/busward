// A small in-process daily scheduler (founder decision 2026-11-26: a timer, not pg-boss, while
// the server is one process). Runs a job at a local wall-clock time in America/Toronto.

import { TRANSIT_TZ, type Clock } from '@busward/shared';

/**
 * The next instant strictly after `now` when the Toronto wall clock reads `at`. On the
 * spring-forward day a time inside the skipped hour runs at the first instant after it
 * (Temporal's "compatible" disambiguation); on the fall-back day a repeated time runs once,
 * at its first occurrence.
 */
export function nextRunAt(now: Temporal.Instant, at: Temporal.PlainTime): Temporal.Instant {
  const today = now.toZonedDateTimeISO(TRANSIT_TZ).toPlainDate();
  for (let days = 0; days <= 2; days++) {
    const candidate = today
      .add({ days })
      .toZonedDateTime({ timeZone: TRANSIT_TZ, plainTime: at })
      .toInstant();
    if (Temporal.Instant.compare(candidate, now) > 0) return candidate;
  }
  throw new Error('unreachable: a local time occurs within two days');
}

export interface DailyLog {
  info(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

/**
 * Run `job` every day at `at` (Toronto) until `signal` aborts. A failing job is logged and
 * retried at the next scheduled time; it never stops the schedule.
 */
export async function runDaily(
  name: string,
  at: Temporal.PlainTime,
  job: () => Promise<void>,
  deps: {
    clock: Clock;
    log: DailyLog;
    sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  },
  signal: AbortSignal,
): Promise<void> {
  // A function, so TypeScript does not narrow `aborted` to false after the await below.
  const stopped = () => signal.aborted;
  while (!stopped()) {
    const next = nextRunAt(deps.clock(), at);
    const waitMs = Math.max(0, next.epochMilliseconds - deps.clock().epochMilliseconds);
    deps.log.info({ job: name, next: next.toString() }, 'daily job scheduled');
    await deps.sleep(waitMs, signal);
    if (stopped()) return;
    try {
      await job();
    } catch (err) {
      deps.log.error({ err, job: name }, 'daily job failed');
    }
  }
}
