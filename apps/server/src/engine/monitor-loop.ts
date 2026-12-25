// The live monitor (CLAUDE.md §5.3–§5.5): every 30 s, step each commute that is due, send what
// it says, and save its state. Runs in the one polling process; "I missed it" from the API runs
// through the same object, and one lock per plan keeps the two from interleaving.
//
// Order: record the intent, send, then save. The intent (monitor-store.ts) is the state the
// commute moves to once the message is sent; it takes effect only if notification_log shows the
// send was attempted. So a crash after sending resumes from the state after the send (no repeat,
// and no contradictory alert from re-judging the bus with the old state), and a crash before
// sending steps again from the state in force (the alert is not lost). DECISIONS 2026-11-25.

import type { LiveIndex } from '@busward/gtfs/live';
import { missed as missedStep, type StepInput, type StepResult } from '@busward/gtfs/monitor';
import { alternativeFinder } from '@busward/gtfs/plan';
import { stepWithPosition, type PositionContext } from '@busward/gtfs/position';
import { INITIAL_RETURN_STATE, stepReturn } from '@busward/gtfs/return-alert';
import { commuteBuffer, stepWithWeather, type WeatherForecast } from '@busward/gtfs/weather';
import type { FeedIndex } from '@busward/gtfs/timetable';
import { transitDate, type Clock } from '@busward/shared';
import type pg from 'pg';
import { deleteOldPositions } from '../jobs/retention.ts';
import type { Notifier } from '../notify/notifier.ts';
import { alertText, offersMissed, type Names } from './alert-text.ts';
import type { CampusStops } from './campus-stops.ts';
import { loadDueLastBus, tickLastBus, type LastBusDeps } from './last-bus-loop.ts';
import {
  clearEndedWalks,
  deleteEndedPositions,
  loadDue,
  loadDueReturns,
  type OnUnreadable,
  loadOne,
  save,
  saveIntent,
  saveReturn,
  type MonitoredCommute,
  type ReturnCommute,
} from './monitor-store.ts';
import { returnText } from './return-text.ts';
import type { Timetables } from './timetables.ts';

export interface MonitorLog {
  info(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface MonitorDeps {
  pool: pg.Pool;
  timetables: Timetables;
  /** Each building's candidate stops, as for the planner. */
  campusStops: CampusStops;
  notifier: Pick<Notifier, 'send' | 'pushesSentToday'>;
  clock: Clock;
  /** The latest Trip Updates as a LiveIndex, or NO_LIVE when there is none or it is stale. */
  live: () => LiveIndex;
  /**
   * The usable London forecast, or null (none, stale, or weather not polled in this process):
   * then no weather buffer (gtfs/weather.ts). Omitted: never any.
   */
  weather?: () => WeatherForecast | null;
  log: MonitorLog;
}

export interface TickSummary {
  commutes: number;
  messages: number;
  conflicts: number;
  errors: number;
}

export type MissedOutcome =
  | { status: 'ok'; state: string; leaveAt: string }
  | { status: 'not_found' }
  | { status: 'conflict' };

export interface Monitor {
  tick(): Promise<TickSummary>;
  /** "I missed it" (§5.3) for one of this device's commutes. */
  missed(deviceId: string, planId: string): Promise<MissedOutcome>;
}

/** Route and stop names as riders see them: "2", not "02"; no " - #538" stop-number suffix. */
export function namesFrom(index: FeedIndex | undefined): Names {
  return {
    route: (id) => (index?.routes.get(id)?.shortName ?? id).replace(/^0+(?=\d)/, ''),
    stop: (id) => (index?.stops.get(id)?.name ?? id).replace(/\s+-\s+#\d+$/, ''),
  };
}

export function createMonitor(deps: MonitorDeps): Monitor {
  const weather = deps.weather ?? (() => null);
  const locks = new Map<string, Promise<unknown>>();

  /** Run `fn` after anything already running for this plan. */
  function locked<T>(planId: string, fn: () => Promise<T>): Promise<T> {
    const previous = locks.get(planId) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(fn);
    locks.set(planId, run);
    void run
      .catch(() => undefined)
      .then(() => {
        if (locks.get(planId) === run) locks.delete(planId);
      });
    return run;
  }

  async function homesOf(deviceId: string) {
    const res = await deps.pool.query<{ stop_id: string; walk_minutes: number }>(
      'select stop_id, walk_minutes from places where device_id = $1 order by position',
      [deviceId],
    );
    return res.rows.map((r) => ({ stopId: r.stop_id, walkMin: r.walk_minutes }));
  }

  async function inputFor(c: MonitoredCommute, now: Temporal.Instant, live: LiveIndex) {
    const [sentToday, day, homes] = await Promise.all([
      deps.notifier.pushesSentToday(c.deviceId, transitDate(now)),
      deps.timetables.forDate(c.serviceDate),
      homesOf(c.deviceId),
    ]);
    const input: StepInput = {
      now,
      live,
      headsUpMin: c.headsUpMin,
      quietHours: c.quietHours,
      sentToday,
      ...(day === null
        ? {}
        : {
            findAlternative: alternativeFinder(
              day.timetable,
              homes,
              deps.campusStops.forIndex(day.timetable.index)(c.buildingCode),
            ),
          }),
    };
    const stops = day?.timetable.index.stops;
    const positions: PositionContext = { position: c.position, stopAt: (id) => stops?.get(id) };
    return { input, names: namesFrom(day?.timetable.index), positions };
  }

  /** Record the intent, send the message (if any), then save. Returns false on a conflict. */
  async function apply(
    c: MonitoredCommute,
    r: StepResult,
    now: Temporal.Instant,
    names: Names,
  ): Promise<boolean> {
    const m = r.message;
    let lock = c;
    if (m !== null) {
      const updatedAt = await saveIntent(deps.pool, c, m, r.state, r.watch, now);
      if (updatedAt === null) return false;
      lock = { ...c, updatedAt };
      const text = alertText(m, {
        names,
        building: c.buildingCode,
        classStartAt: c.watch.classStartAt,
        now,
        weather: r.state.told?.weather ?? null,
      });
      await deps.notifier.send({
        planId: c.id,
        deviceId: c.deviceId,
        kind: m.kind,
        sequence: m.sequence,
        title: text.title,
        body: text.body,
        // For the app: open this commute, or report it missed from the button (§5.3).
        data: { plan_id: c.id, kind: m.kind },
        timeSensitive: m.urgent,
        missedAction: offersMissed(m, r.state.phase),
        ...(m.held === null ? {} : { suppressed: m.held }),
      });
    }
    // A resumed commute is saved even if unchanged, so its state column catches up.
    if (m === null && !c.resumed && r.state === c.state && r.watch === c.watch) return true;
    return save(deps.pool, lock, r.state, r.watch, now);
  }

  /** §2.4 #6: one digest of buses home, before the last class ends. */
  async function tickReturn(c: ReturnCommute, now: Temporal.Instant, live: LiveIndex) {
    const [sentToday, day] = await Promise.all([
      deps.notifier.pushesSentToday(c.deviceId, transitDate(now)),
      deps.timetables.forDate(c.serviceDate),
    ]);
    // The planned buses only: broken ones are dropped, not replaced (DECISIONS 2026-11-25).
    const r = stepReturn(INITIAL_RETURN_STATE, c.watch, {
      now,
      live,
      quietHours: c.quietHours,
      sentToday,
    });
    if (r.message !== null) {
      const text = returnText(r.message, namesFrom(day?.timetable.index));
      await deps.notifier.send({
        planId: c.id,
        deviceId: c.deviceId,
        kind: 'return',
        sequence: r.message.sequence,
        title: text.title,
        body: text.body,
        data: { plan_id: c.id, kind: 'return' },
        timeSensitive: false,
        ...(r.message.held === null ? {} : { suppressed: r.message.held }),
      });
    }
    if (r.state.phase === 'PLANNED') return { message: false, saved: true };
    return {
      message: r.message !== null,
      saved: await saveReturn(deps.pool, c, r.state.phase, now),
    };
  }

  const lastBusDeps: LastBusDeps = {
    notifier: deps.notifier,
    names: async (date) => namesFrom((await deps.timetables.forDate(date))?.timetable.index),
  };

  return {
    async tick() {
      const now = deps.clock();
      const live = deps.live();
      const summary: TickSummary = { commutes: 0, messages: 0, conflicts: 0, errors: 0 };
      // Neither an unreadable commute nor a loader that fails may stop the others (F6).
      const load = async <T>(
        kind: string,
        loader: (db: typeof deps.pool, at: typeof now, onUnreadable: OnUnreadable) => Promise<T[]>,
      ): Promise<T[]> => {
        try {
          return await loader(deps.pool, now, (planId, err) => {
            summary.errors++;
            deps.log.error({ err, planId, kind }, 'monitor: stored commute unreadable');
          });
        } catch (err) {
          summary.errors++;
          deps.log.error({ err, kind }, 'monitor: loading commutes failed');
          return [];
        }
      };
      // A return still PLANNED when loaded gets its digest this tick and the last-bus warning
      // (which needs DONE or EXPIRED) no earlier than the next.
      const [due, returns, lastBuses] = await Promise.all([
        load('outbound', loadDue),
        load('return', loadDueReturns),
        load('last_bus', loadDueLastBus),
      ]);
      summary.commutes = due.length + returns.length + lastBuses.length;
      for (const c of returns) {
        try {
          await locked(c.id, async () => {
            const r = await tickReturn(c, now, live);
            if (r.message) summary.messages++;
            if (!r.saved) summary.conflicts++;
          });
        } catch (err) {
          summary.errors++;
          deps.log.error({ err, planId: c.id }, 'monitor: trip home failed');
        }
      }
      for (const c of lastBuses) {
        try {
          await locked(c.id, async () => {
            if (await tickLastBus(lastBusDeps, c, now, live)) summary.messages++;
          });
        } catch (err) {
          summary.errors++;
          deps.log.error({ err, planId: c.id }, 'monitor: last-bus warning failed');
        }
      }
      for (const c of due) {
        try {
          await locked(c.id, async () => {
            const { input, names, positions } = await inputFor(c, now, live);
            // With the weather buffer (weather.ts) and the student's position when the phone
            // sent one (position.ts).
            const buffer = commuteBuffer(c.state, c.watch, weather(), live, now);
            const r = stepWithWeather(c.state, c.watch, input, buffer, (s, w, i) =>
              stepWithPosition(s, w, i, positions),
            );
            if (r.message !== null) summary.messages++;
            if (!(await apply(c, r, now, names))) summary.conflicts++;
          });
        } catch (err) {
          summary.errors++;
          // IDs only; never schedule contents or text (§8).
          deps.log.error({ err, planId: c.id }, 'monitor: commute failed');
        }
      }
      // §10.5: no position outlives its trip, or 24 h if the first rule fails (F9: the nightly
      // job alone could leave one for almost 48 h), and nor does the walk worked out from it
      // (F10). A failure here is retried next tick.
      for (const clean of [deleteEndedPositions, deleteOldPositions, clearEndedWalks]) {
        try {
          await clean(deps.pool, now);
        } catch (err) {
          summary.errors++;
          deps.log.error({ err, rule: clean.name }, 'monitor: deleting trip positions failed');
        }
      }
      if (summary.messages > 0 || summary.errors > 0 || summary.conflicts > 0) {
        deps.log.info({ ...summary }, 'monitor tick');
      }
      return summary;
    },

    missed(deviceId, planId) {
      return locked(planId, async () => {
        const now = deps.clock();
        const c = await loadOne(deps.pool, deviceId, planId);
        if (c === null) return { status: 'not_found' };
        const live = deps.live();
        const { input, names } = await inputFor(c, now, live);
        const buffer = commuteBuffer(c.state, c.watch, weather(), live, now);
        const r = stepWithWeather(c.state, c.watch, input, buffer, missedStep);
        if (!(await apply(c, r, now, names))) return { status: 'conflict' };
        const leg = r.watch.primary.legs[0];
        return {
          status: 'ok',
          state: r.state.phase,
          leaveAt: (leg?.departAt ?? now)
            .subtract({ minutes: r.watch.primary.from.walkMin + (buffer?.homeMin ?? 0) })
            .toString(),
        };
      });
    },
  };
}
