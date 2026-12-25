// The last-bus warning on the server (CLAUDE.md §2.4 F7; DECISIONS 2026-12-08): load the return
// commutes whose last bus home is near, ask the pure step (packages/gtfs/src/last-bus.ts), and
// send. No state of its own: the warning is (plan, 'return', 1) in notification_log, inserted
// before sending (§5.4), so a restart or a second process can never send it twice, and a plan
// whose key exists is no longer loaded. Everything else (skips, pause, a later block) is read
// from Postgres on every tick, so nothing is lost or repeated across a restart (§7.1).

import { stepLastBus, type LastBusWatch } from '@busward/gtfs/last-bus';
import type { LiveIndex } from '@busward/gtfs/live';
import { transitDate } from '@busward/shared';
import type pg from 'pg';
import { z } from 'zod';
import type { Notifier } from '../notify/notifier.ts';
import { lastBusText } from './last-bus-text.ts';
import type { Names } from './alert-text.ts';
import { parseStoredOption, readEach, type OnUnreadable } from './monitor-store.ts';

/** Load while the last bus's scheduled leave time is this close ahead (early buses)… */
export const LAST_BUS_LOAD_AHEAD_MIN = 45;
/** …or this far behind (late buses: 97 min was seen on 2026-12-02). */
export const LAST_BUS_LOAD_BEHIND_MIN = 180;

const StoredReturn = z.looseObject({
  readyAt: z.string().transform((s) => Temporal.Instant.from(s)),
  lastBus: z.unknown().transform(parseStoredOption),
});

export interface LastBusCommute {
  id: string;
  deviceId: string;
  serviceDate: Temporal.PlainDate;
  watch: LastBusWatch;
  quietHours: { startSecs: number; endSecs: number } | null;
}

/**
 * Return commutes whose warning may be due: the digest's turn is over (DONE, or EXPIRED when
 * the server missed it), the last bus is near, the warning not yet logged, the day not skipped
 * (whole day, or the block's last class: skipping a block writes a skip for each of its
 * classes) or paused, and no later return that day (only the day's last block can strand the
 * student). A SKIPPED return ("not taking the bus home") never gets one.
 */
export async function loadDueLastBus(
  db: pg.Pool | pg.PoolClient,
  now: Temporal.Instant,
  onUnreadable: OnUnreadable,
): Promise<LastBusCommute[]> {
  const res = await db.query<{
    id: string;
    device_id: string;
    service_date: string;
    plan: unknown;
    quiet_start_secs: number | null;
    quiet_end_secs: number | null;
  }>(
    `select p.id, p.device_id, p.service_date::text as service_date, p.plan,
            s.quiet_start_secs, s.quiet_end_secs
       from commute_plans p join settings s on s.device_id = p.device_id
      where p.kind = 'return' and p.state in ('DONE', 'EXPIRED')
        and p.service_date >= $1
        and (p.plan #>> '{lastBus,leaveAt}')::timestamptz between $2 and $3
        and (s.paused_until is null or s.paused_until <= p.service_date)
        and not exists (select 1 from notification_log n
                         where n.plan_id = p.id and n.kind = 'return' and n.sequence = 1)
        and not exists (select 1 from skips k
                         where k.device_id = p.device_id and k.date = p.service_date
                           and (k.item_id is null or k.item_id = p.item_id))
        and not exists (select 1 from commute_plans q
                         where q.device_id = p.device_id and q.service_date = p.service_date
                           and q.kind = 'return' and q.target_at > p.target_at)`,
    [
      transitDate(now).subtract({ days: 1 }).toString(),
      now.subtract({ minutes: LAST_BUS_LOAD_BEHIND_MIN }).toString(),
      now.add({ minutes: LAST_BUS_LOAD_AHEAD_MIN }).toString(),
    ],
  );
  const read = (r: (typeof res.rows)[number]) => ({
    id: r.id,
    deviceId: r.device_id,
    serviceDate: Temporal.PlainDate.from(r.service_date),
    watch: StoredReturn.parse(r.plan),
    quietHours:
      r.quiet_start_secs === null || r.quiet_end_secs === null
        ? null
        : { startSecs: r.quiet_start_secs, endSecs: r.quiet_end_secs },
  });
  return readEach(res.rows, read, onUnreadable);
}

export interface LastBusDeps {
  notifier: Pick<Notifier, 'send' | 'pushesSentToday'>;
  names: (serviceDate: Temporal.PlainDate) => Promise<Names>;
}

/** One poll for one commute. True when a warning was sent or logged as held. */
export async function tickLastBus(
  deps: LastBusDeps,
  c: LastBusCommute,
  now: Temporal.Instant,
  live: LiveIndex,
): Promise<boolean> {
  const sentToday = await deps.notifier.pushesSentToday(c.deviceId, transitDate(now));
  const r = stepLastBus(c.watch, { now, live, quietHours: c.quietHours, sentToday });
  if (r.action !== 'send') return false;
  const m = r.message;
  const text = lastBusText(m, await deps.names(c.serviceDate));
  await deps.notifier.send({
    planId: c.id,
    deviceId: c.deviceId,
    kind: m.kind,
    sequence: m.sequence,
    title: text.title,
    body: text.body,
    data: { plan_id: c.id, kind: 'last_bus' },
    timeSensitive: false,
    leaveChannel: true,
    ttlSecs: m.ttlSecs,
    ...(m.held === null ? {} : { suppressed: m.held }),
  });
  return true;
}
