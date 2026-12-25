// Feed logger (CLAUDE.md §4.4): writes "the bus passed this stop" observations to
// rt_observations for every stop in the feed (founder decision 2026-11-25: log all stops).
// Rows that fail to write are kept and retried on the next poll, up to a cap.

import { ObservationTracker, type Observation } from '@busward/gtfs/observe';
import type { TripUpdatesFeed } from '@busward/gtfs/rt';
import { expectedDeparture } from '@busward/gtfs/live';
import { versionFor } from '@busward/gtfs/service';
import { serviceDayOrigin } from '@busward/shared';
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

interface Timetabled {
  stopId: string;
  departureSecs: number;
}

/** Timetable rows for the observations' (version, trip, sequence), keyed `version|trip|seq`. */
async function timetabledStops(
  db: Db,
  wanted: readonly (readonly [versionId: number, tripId: string, seq: number])[],
): Promise<Map<string, Timetabled>> {
  const out = new Map<string, Timetabled>();
  if (wanted.length === 0) return out;
  const r = await db.query<{
    feed_version_id: number;
    trip_id: string;
    stop_sequence: number;
    stop_id: string;
    departure_secs: number;
  }>(
    `select st.feed_version_id, st.trip_id, st.stop_sequence, st.stop_id, st.departure_secs
       from unnest($1::int[], $2::text[], $3::int[]) as w(v, trip_id, seq)
       join stop_times st
         on st.feed_version_id = w.v and st.trip_id = w.trip_id and st.stop_sequence = w.seq`,
    [wanted.map((w) => w[0]), wanted.map((w) => w[1]), wanted.map((w) => w[2])],
  );
  for (const x of r.rows) {
    out.set(`${String(x.feed_version_id)}|${x.trip_id}|${String(x.stop_sequence)}`, {
      stopId: x.stop_id,
      departureSecs: x.departure_secs,
    });
  }
  return out;
}

/**
 * Rows for rt_observations. The scheduled departure is the timetabled one from the static
 * version in force on the service date, never LTC's `scheduled_time`: at a timed wait LTC sends
 * an untracked trip's *arrival* there (live.ts), and statistics key on scheduled time (§4.4), so
 * LTC's value would split one stop's history between two keys.
 *
 * When the timetable has no such stop (no version in force, a trip the version does not have,
 * or a stop_id that differs from the static trip's at that sequence), the row is kept with the
 * observed time, cancel and skip flags, but scheduled time and delay are null: we cannot tell
 * whether LTC's scheduled_time is the departure or a timed wait's arrival, and a guessed key or
 * a delay 10 minutes off would put wrong numbers in the statistics. Trip, sequence and service
 * date stay on the row, so it can be keyed later from the archived zip (DECISIONS.md 2026-12-01).
 */
async function toRows(
  db: Db,
  observations: readonly Observation[],
): Promise<(readonly unknown[])[]> {
  if (observations.length === 0) return [];
  const versions = await listFeedVersions(db);
  const versionOf = observations.map((o) => versionFor(versions, o.serviceDate)?.id ?? null);
  const wanted = new Map<string, readonly [number, string, number]>();
  observations.forEach((o, i) => {
    const v = versionOf[i];
    if (v == null) return;
    wanted.set(`${String(v)}|${o.tripId}|${String(o.stopSequence)}`, [v, o.tripId, o.stopSequence]);
  });
  const timetable = await timetabledStops(db, [...wanted.values()]);

  return observations.map((o, i) => {
    const v = versionOf[i] ?? null;
    const t =
      v === null ? undefined : timetable.get(`${String(v)}|${o.tripId}|${String(o.stopSequence)}`);
    const origin = serviceDayOrigin(o.serviceDate);
    const scheduled =
      t !== undefined && t.stopId === o.stopId ? origin.add({ seconds: t.departureSecs }) : null;
    // The bus does not leave a timed wait before its timetabled departure, whatever LTC
    // predicted for an untracked trip (the same reading as everywhere else, live.ts).
    const observed =
      o.observed === null || scheduled === null
        ? o.observed
        : expectedDeparture({ time: o.observed, scheduled: o.scheduled }, scheduled);
    return [
      o.serviceDate.toString(),
      o.tripId,
      o.stopSequence,
      o.routeId,
      o.directionId,
      o.stopId,
      scheduled === null ? null : Math.round(scheduled.since(origin).total('seconds')),
      observed?.toString() ?? null,
      observed === null || scheduled === null
        ? null
        : Math.round(observed.since(scheduled).total('seconds')),
      o.wasCanceled,
      o.wasSkipped,
      v,
    ];
  });
}

/** Write observations to rt_observations; a stop already logged is left as it was. */
export async function writeObservations(
  db: Db,
  observations: readonly Observation[],
): Promise<void> {
  await insertRows(db, 'rt_observations', COLUMNS, await toRows(db, observations), {
    ignoreConflicts: true,
  });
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
      await writeObservations(db, batch);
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
