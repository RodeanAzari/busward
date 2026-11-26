// Feed logger (CLAUDE.md §4.4): writes "the bus passed this stop" observations to
// rt_observations for every stop in the feed (founder decision 2026-11-25: log all stops).
// Rows that fail to write are kept and retried on the next poll, up to a cap.

import { ObservationTracker, type Observation } from '@bustle/gtfs/observe';
import type { TripUpdatesFeed } from '@bustle/gtfs/rt';
import { versionFor } from '@bustle/gtfs/service';
import { serviceDayOrigin } from '@bustle/shared';
import { insertRows, type Db } from '../db/insert-rows.ts';
import { listFeedVersions } from './static-loader.ts';
import type { PollerLog } from './poller.ts';

/** ~6 hours of a full LTC feed's observations; beyond this the oldest pending rows are dropped. */
export const MAX_PENDING = 200_000;

const COLUMNS = [
  ['service_date', 'date'],
  ['trip_id', 'text'],
  ['stop_sequence', 'int'],
  ['route_id', 'text'],
  ['direction_id', 'smallint'],
  ['stop_id', 'text'],
  ['scheduled_departure_secs', 'int'],
  ['observed_departure_ts', 'timestamptz'],
  ['delay_secs', 'int'],
  ['was_canceled', 'boolean'],
  ['was_skipped', 'boolean'],
  ['feed_version_id', 'int'],
] as const;

export async function toRows(
  db: Db,
  observations: readonly Observation[],
): Promise<(readonly unknown[])[]> {
  if (observations.length === 0) return [];
  const versions = await listFeedVersions(db);
  return observations.map((o) => [
    o.serviceDate.toString(),
    o.tripId,
    o.stopSequence,
    o.routeId,
    o.directionId,
    o.stopId,
    o.scheduled === null
      ? null
      : Math.round(o.scheduled.since(serviceDayOrigin(o.serviceDate)).total('seconds')),
    o.observed?.toString() ?? null,
    o.delaySecs,
    o.wasCanceled,
    o.wasSkipped,
    versionFor(versions, o.serviceDate)?.id ?? null,
  ]);
}

export function createFeedLogger(db: Db, log: PollerLog) {
  const tracker = new ObservationTracker();
  let pending: Observation[] = [];

  return {
    get pending(): number {
      return pending.length;
    },
    /** Throws if the write fails; the observations stay pending for the next call. */
    async onTripUpdates(feed: TripUpdatesFeed): Promise<void> {
      const r = tracker.update(feed);
      pending.push(...r.observations);
      if (pending.length > MAX_PENDING) {
        const dropped = pending.length - MAX_PENDING;
        pending = pending.slice(dropped);
        log.warn({ dropped }, 'feed logger: pending observations over cap, oldest dropped');
      }
      const batch = pending;
      await insertRows(db, 'rt_observations', COLUMNS, await toRows(db, batch), {
        ignoreConflicts: true,
      });
      pending = pending.slice(batch.length);
      log.info(
        {
          observed: r.observations.length,
          written: batch.length,
          watching: tracker.size,
          discarded: r.discarded,
          duplicates: r.duplicates,
        },
        'feed logger',
      );
    },
  };
}
