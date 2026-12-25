// When planning runs (CLAUDE.md §5.2): nightly for everyone, and for one device whenever its
// schedule, places or settings change. Runs for one device are serialised so two quick edits
// cannot race each other's writes.

import { calendarDay } from '@busward/campus';
import { transitDate } from '@busward/shared';
import { academicCalendar, planDevice, type PlanDeps, type PlanOutcome } from './plan-device.ts';

export interface PlannerLog {
  info(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface Planner {
  /** Plan today (Toronto) for `deviceId`, after any run already queued for it. */
  replan(deviceId: string): Promise<PlanOutcome>;
  /** Plan `date` for every device with a schedule; one failure does not stop the rest. */
  planAll(date: Temporal.PlainDate): Promise<{ devices: number; failed: number }>;
}

export function createPlanner(deps: PlanDeps, log: PlannerLog): Planner {
  const queues = new Map<string, Promise<unknown>>();

  function serialised(deviceId: string, date: Temporal.PlainDate): Promise<PlanOutcome> {
    const previous = queues.get(deviceId) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(() => planDevice(deps, deviceId, date));
    queues.set(deviceId, run);
    void run
      .catch(() => undefined)
      .then(() => {
        if (queues.get(deviceId) === run) queues.delete(deviceId);
      });
    return run;
  }

  return {
    replan(deviceId) {
      return serialised(deviceId, transitDate(deps.clock()));
    },
    async planAll(date) {
      const started = performance.now();
      if (calendarDay(academicCalendar, date).status === 'not_covered') {
        // Once per nightly run: items are planned on their own dates until the file is updated.
        log.error({ date: date.toString() }, 'academic calendar does not cover this date');
      }
      const res = await deps.pool.query<{ device_id: string }>(
        'select distinct device_id from schedule_items',
      );
      let failed = 0;
      const outcomes: Record<string, number> = {};
      for (const { device_id } of res.rows) {
        try {
          const o = await serialised(device_id, date);
          outcomes[o.status] = (outcomes[o.status] ?? 0) + 1;
        } catch (err) {
          failed++;
          // The device id only; never schedule contents (§8).
          log.error({ err, deviceId: device_id }, 'planning failed for a device');
        }
      }
      log.info(
        {
          date: date.toString(),
          devices: res.rows.length,
          failed,
          outcomes,
          ms: Math.round(performance.now() - started),
        },
        'planned all devices',
      );
      return { devices: res.rows.length, failed };
    },
  };
}
