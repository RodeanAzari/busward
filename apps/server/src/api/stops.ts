import type { FastifyInstance } from 'fastify';
import { versionFor } from '@busward/gtfs/service';
import { StopsResponse, transitDate, type Clock } from '@busward/shared';
import { listFeedVersions, type LoadedVersion } from '../feeds/static-loader.ts';
import type { ApiDeps } from './deps.ts';
import { ApiError } from './errors.ts';
import type pg from 'pg';

/**
 * The feed version whose stops the app searches and home stops are checked against: the one
 * in force on `date`, else the next one to start (LTC publishes a schedule weeks before it
 * starts, so a fresh server may hold only an upcoming version). Null if neither exists.
 */
export function stopsVersionFor<V extends LoadedVersion>(
  versions: readonly V[],
  date: Temporal.PlainDate,
): V | null {
  const inForce = versionFor(versions, date);
  if (inForce !== null) return inForce;
  let next: V | null = null;
  for (const v of versions) {
    if (Temporal.PlainDate.compare(v.start, date) <= 0) continue;
    if (next === null) {
      next = v;
      continue;
    }
    const c = Temporal.PlainDate.compare(v.start, next.start);
    if (c < 0 || (c === 0 && Temporal.Instant.compare(v.loadedAt, next.loadedAt) > 0)) next = v;
  }
  return next;
}

export async function stopsVersion(pool: pg.Pool, clock: Clock): Promise<LoadedVersion> {
  const version = stopsVersionFor(await listFeedVersions(pool), transitDate(clock()));
  if (version === null) {
    throw new ApiError(503, 'no_static_feed', 'Stop data is not available yet');
  }
  return version;
}

export function stopRoutes(app: FastifyInstance, deps: ApiDeps): void {
  // The list changes only with the feed version, so its id is the ETag.
  app.get('/v1/stops', async (request, reply) => {
    const version = await stopsVersion(deps.pool, deps.clock);
    const etag = `"stops-${String(version.id)}"`;
    void reply.header('cache-control', 'private, max-age=3600').header('etag', etag);
    if (request.headers['if-none-match'] === etag) return reply.code(304).send();
    // Boarding points only (location_type 0); stations and entrances cannot be home stops.
    const res = await deps.pool.query(
      `select stop_id, code, name, lat, lon from stops
        where feed_version_id = $1 and location_type = 0 order by stop_id`,
      [version.id],
    );
    return StopsResponse.parse({ feed_version: version.feedVersion, stops: res.rows });
  });
}
