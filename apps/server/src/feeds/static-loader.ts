// Load a GTFS static zip into Postgres as a new feed version (CLAUDE.md §4.1, §4.3, §5.5).
// Validation happens before any write, and the write is one transaction, so a bad or
// interrupted load leaves every existing version exactly as it was.

import {
  FeedValidationError,
  parseShapesZip,
  parseStaticZip,
  type Shape,
  type StaticFeed,
} from '@busward/gtfs/static';
import { versionFor, type FeedVersionSpan } from '@busward/gtfs/service';
import { transitDate, type Clock } from '@busward/shared';
import { insertRows, type Db } from '../db/insert-rows.ts';
import { sha256 } from './capture.ts';

export type { Db };

export type LoadResult =
  | {
      status: 'loaded';
      id: number;
      feedVersion: string;
      rows: number;
      /** Shapes stored (0 when shapes.txt is absent or was rejected). */
      shapes: number;
      /** Problems that made shapes.txt be skipped; 0 when it loaded. Logged as a warning. */
      shapeProblems: number;
    }
  | { status: 'already_loaded'; id: number };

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

/** Insert one version's shapes, one row per shape (DECISIONS 2026-12-08). */
async function writeShapes(db: Db, id: number, shapes: readonly Shape[]): Promise<void> {
  if (shapes.length === 0) return;
  // A row holds arrays, which unnest (insertRows) cannot build, so the rows go as one JSON
  // parameter; json_to_recordset turns each JSON array into float8[].
  await db.query(
    `insert into shapes (feed_version_id, shape_id, lats, lons)
     select $1, s.shape_id, s.lats, s.lons
       from json_to_recordset($2::json) as s(shape_id text, lats float8[], lons float8[])`,
    [
      id,
      JSON.stringify(
        shapes.map((s) => ({
          shape_id: s.shapeId,
          lats: s.points.map((p) => p.lat),
          lons: s.points.map((p) => p.lon),
        })),
      ),
    ],
  );
}

/** The zip's shapes, or none with the number of problems found if shapes.txt is bad. */
function shapesOrNone(zip: Uint8Array): { shapes: Shape[]; problems: number } {
  try {
    return { shapes: parseShapesZip(zip), problems: 0 };
  } catch (err) {
    if (err instanceof FeedValidationError) return { shapes: [], problems: err.problems.length };
    throw err;
  }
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
  // Shapes only draw the map (Phase 2): a bad shapes.txt loads the feed without them, so it can
  // never hold back the schedule that alerts depend on (CLAUDE.md §2.1).
  const { shapes, problems: shapeProblems } = shapesOrNone(zip);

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
    await writeShapes(db, id, shapes);
    await db.query('commit');
    return {
      status: 'loaded',
      id,
      feedVersion: feed.info.version,
      rows,
      shapes: shapes.length,
      shapeProblems,
    };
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

/**
 * Fill `shapes` for loaded versions that have none, from their archived zips. Versions loaded
 * before the table existed (migration 0008) have no shapes; this runs at server start so the
 * version in force gets them without a manual step. A version whose zip has no shapes.txt, or
 * is not archived, is left as it is and reparsed (shapes.txt only) at the next start; so is one
 * whose shapes.txt is bad (`rejected`), without stopping the others.
 */
export async function backfillShapes(
  db: Db,
): Promise<{ filled: number[]; notArchived: number[]; rejected: number[] }> {
  const missing = await db.query<{ id: number; sha256: string }>(
    `select v.id, v.sha256 from feed_versions v
      where not exists (select 1 from shapes s where s.feed_version_id = v.id)
      order by v.id`,
  );
  const filled: number[] = [];
  const notArchived: number[] = [];
  const rejected: number[] = [];
  for (const v of missing.rows) {
    const res = await db.query<{ zip: Buffer }>(
      'select zip from static_feed_archive where sha256 = $1',
      [v.sha256],
    );
    const zip = res.rows[0]?.zip;
    if (zip === undefined) {
      notArchived.push(v.id);
      continue;
    }
    const { shapes, problems } = shapesOrNone(new Uint8Array(zip));
    if (problems > 0) rejected.push(v.id);
    if (shapes.length === 0) continue;
    // One statement, so a crash leaves the version with all its shapes or none.
    await writeShapes(db, v.id, shapes);
    filled.push(v.id);
  }
  return { filled, notArchived, rejected };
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
