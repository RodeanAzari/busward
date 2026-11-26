// Load a GTFS static zip into Postgres as a new feed version (CLAUDE.md §4.1, §4.3, §5.5).
// Validation happens before any write, and the write is one transaction, so a bad or
// interrupted load leaves every existing version exactly as it was.

import type pg from 'pg';
import { parseStaticZip, type StaticFeed } from '@bustle/gtfs/static';
import { versionFor, type FeedVersionSpan } from '@bustle/gtfs/service';
import { transitDate, type Clock } from '@bustle/shared';
import { sha256 } from './capture.ts';

/** Any connected client: a pg.Client, or one checked out of a pool. */
export type Db = Pick<pg.ClientBase, 'query'>;

export type LoadResult =
  | { status: 'loaded'; id: number; feedVersion: string; rows: number }
  | { status: 'already_loaded'; id: number };

const BATCH = 20_000;

/**
 * Bulk insert with one array parameter per column (`unnest`), so a batch is a single
 * parameterised statement. Table and column names are constants from this file, never input.
 */
async function insertRows(
  db: Db,
  table: string,
  columns: readonly (readonly [name: string, pgType: string])[],
  rows: readonly (readonly unknown[])[],
): Promise<void> {
  const names = columns.map(([n]) => n).join(', ');
  const arrays = columns.map(([, t], i) => `$${String(i + 1)}::${t}[]`).join(', ');
  const text = `insert into ${table} (${names}) select * from unnest(${arrays})`;
  for (let start = 0; start < rows.length; start += BATCH) {
    const batch = rows.slice(start, start + BATCH);
    await db.query(
      text,
      columns.map((_, c) => batch.map((r) => r[c])),
    );
  }
}

async function writeFeed(db: Db, id: number, feed: StaticFeed): Promise<number> {
  await insertRows(
    db,
    'routes',
    [
      ['feed_version_id', 'int'],
      ['route_id', 'text'],
      ['short_name', 'text'],
      ['long_name', 'text'],
      ['route_type', 'smallint'],
      ['color', 'text'],
    ],
    feed.routes.map((r) => [id, r.routeId, r.shortName, r.longName, r.type, r.color]),
  );
  await insertRows(
    db,
    'stops',
    [
      ['feed_version_id', 'int'],
      ['stop_id', 'text'],
      ['code', 'text'],
      ['name', 'text'],
      ['lat', 'float8'],
      ['lon', 'float8'],
      ['location_type', 'smallint'],
      ['parent_station', 'text'],
    ],
    feed.stops.map((s) => [
      id,
      s.stopId,
      s.code,
      s.name,
      s.lat,
      s.lon,
      s.locationType,
      s.parentStation,
    ]),
  );
  await insertRows(
    db,
    'trips',
    [
      ['feed_version_id', 'int'],
      ['trip_id', 'text'],
      ['route_id', 'text'],
      ['service_id', 'text'],
      ['headsign', 'text'],
      ['direction_id', 'smallint'],
      ['block_id', 'text'],
      ['shape_id', 'text'],
    ],
    feed.trips.map((t) => [
      id,
      t.tripId,
      t.routeId,
      t.serviceId,
      t.headsign,
      t.directionId,
      t.blockId,
      t.shapeId,
    ]),
  );
  await insertRows(
    db,
    'stop_times',
    [
      ['feed_version_id', 'int'],
      ['trip_id', 'text'],
      ['stop_sequence', 'int'],
      ['stop_id', 'text'],
      ['arrival_secs', 'int'],
      ['departure_secs', 'int'],
      ['pickup_type', 'smallint'],
      ['drop_off_type', 'smallint'],
    ],
    feed.stopTimes.map((s) => [
      id,
      s.tripId,
      s.stopSequence,
      s.stopId,
      s.arrivalSecs,
      s.departureSecs,
      s.pickupType,
      s.dropOffType,
    ]),
  );
  const day = [
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
    'sunday',
  ] as const;
  await insertRows(
    db,
    'calendar',
    [
      ['feed_version_id', 'int'],
      ['service_id', 'text'],
      ...day.map((d) => [d, 'boolean'] as const),
      ['start_date', 'date'],
      ['end_date', 'date'],
    ],
    feed.calendar.map((c) => [id, c.serviceId, ...c.days, c.start.toString(), c.end.toString()]),
  );
  await insertRows(
    db,
    'calendar_dates',
    [
      ['feed_version_id', 'int'],
      ['service_id', 'text'],
      ['date', 'date'],
      ['exception_type', 'smallint'],
    ],
    feed.calendarDates.map((c) => [id, c.serviceId, c.date.toString(), c.type]),
  );
  return (
    feed.routes.length +
    feed.stops.length +
    feed.trips.length +
    feed.stopTimes.length +
    feed.calendar.length +
    feed.calendarDates.length
  );
}

/**
 * Validate and load `zip` as a new version. The same bytes are loaded once (keyed by sha256).
 * Throws FeedValidationError for a bad feed and rethrows database errors; either way nothing
 * is written.
 */
export async function loadStaticFeed(db: Db, zip: Uint8Array, clock: Clock): Promise<LoadResult> {
  const hash = sha256(zip);
  const existing = await db.query<{ id: number }>(
    'select id from feed_versions where sha256 = $1',
    [hash],
  );
  const found = existing.rows[0];
  if (found) return { status: 'already_loaded', id: found.id };

  const feed = parseStaticZip(zip);

  await db.query('begin');
  try {
    const inserted = await db.query<{ id: number }>(
      `insert into feed_versions (sha256, feed_version, start_date, end_date, loaded_at)
       values ($1, $2, $3, $4, $5) returning id`,
      [
        hash,
        feed.info.version,
        feed.info.start.toString(),
        feed.info.end.toString(),
        clock().toString(),
      ],
    );
    const id = inserted.rows[0]?.id;
    if (id === undefined) throw new Error('feed_versions insert returned no id');
    const rows = await writeFeed(db, id, feed);
    await db.query('commit');
    return { status: 'loaded', id, feedVersion: feed.info.version, rows };
  } catch (err) {
    try {
      await db.query('rollback');
    } catch (rollbackErr) {
      throw new AggregateError([err, rollbackErr], 'static feed load failed and rollback failed', {
        cause: rollbackErr,
      });
    }
    throw err;
  }
}

export interface LoadedVersion extends FeedVersionSpan {
  feedVersion: string;
}

export async function listFeedVersions(db: Db): Promise<LoadedVersion[]> {
  const res = await db.query<{
    id: number;
    feed_version: string;
    start_date: string;
    end_date: string;
    loaded_ms: string;
  }>(
    `select id, feed_version, start_date::text, end_date::text,
            (extract(epoch from loaded_at) * 1000)::bigint::text as loaded_ms
       from feed_versions order by id`,
  );
  return res.rows.map((r) => ({
    id: r.id,
    feedVersion: r.feed_version,
    start: Temporal.PlainDate.from(r.start_date),
    end: Temporal.PlainDate.from(r.end_date),
    loadedAt: Temporal.Instant.fromEpochMilliseconds(Number(r.loaded_ms)),
  }));
}

/** The loaded version in force today (America/Toronto), or null if none covers today. */
export async function currentFeedVersion(db: Db, clock: Clock): Promise<LoadedVersion | null> {
  return versionFor(await listFeedVersions(db), transitDate(clock()));
}
