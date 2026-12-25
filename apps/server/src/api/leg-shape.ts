// The street path of the planned bus between boarding and alighting, for GET
// /v1/plans/:id/vehicle (DECISIONS 2026-12-08). The shape comes from the `shapes` table of the
// feed version whose timetable has the trip; the cut is pure (gtfs/shape.ts).

import type { LatLon } from '@busward/gtfs/geo';
import { cutShape, legShapeInput } from '@busward/gtfs/shape';
import type { Timetable } from '@busward/gtfs/timetable';
import type { LegRef } from '@busward/gtfs/vehicle';
import type { Db } from '../db/insert-rows.ts';

/** Null when the trip has no shape_id, the version has no such shape, or the cut does not fit. */
export async function legShape(
  db: Db,
  feedVersionId: number,
  tt: Timetable,
  leg: LegRef,
): Promise<LatLon[] | null> {
  const input = legShapeInput(tt, leg);
  if (input === null) return null;
  const res = await db.query<{ lats: number[]; lons: number[] }>(
    'select lats, lons from shapes where feed_version_id = $1 and shape_id = $2',
    [feedVersionId, input.shapeId],
  );
  const row = res.rows[0];
  if (row === undefined) return null;
  const points = row.lats.map((lat, i) => ({ lat, lon: row.lons[i] ?? NaN }));
  return cutShape(points, input.stops, input.fromIndex, input.toIndex);
}
