import type { FastifyInstance } from 'fastify';
import { Places, PlacesResponse } from '@busward/shared';
import { insertRows } from '../db/insert-rows.ts';
import { deviceIdOf } from './auth.ts';
import { inTransaction, type ApiDeps } from './deps.ts';
import { ApiError, parseRequest } from './errors.ts';
import { stopsVersion } from './stops.ts';

export function placeRoutes(app: FastifyInstance, deps: ApiDeps): void {
  app.get('/v1/places', async (request) => {
    const res = await deps.pool.query(
      `select stop_id, walk_minutes, label from places where device_id = $1 order by position`,
      [deviceIdOf(request)],
    );
    return PlacesResponse.parse({ places: res.rows });
  });

  // Replaces the whole list. Each stop must be a boarding stop in the version GET /v1/stops serves.
  app.put('/v1/places', async (request) => {
    const deviceId = deviceIdOf(request);
    const { places } = parseRequest(Places, request.body);
    if (places.length > 0) {
      const version = await stopsVersion(deps.pool, deps.clock);
      const known = await deps.pool.query<{ n: number }>(
        `select count(*)::int as n from stops
          where feed_version_id = $1 and location_type = 0 and stop_id = any($2::text[])`,
        [version.id, places.map((p) => p.stop_id)],
      );
      if (known.rows[0]?.n !== places.length) {
        throw new ApiError(422, 'unknown_stop', 'One or more stops do not exist');
      }
    }
    await inTransaction(deps.pool, async (client) => {
      await client.query('delete from places where device_id = $1', [deviceId]);
      await insertRows(
        client,
        'places',
        [
          ['device_id', 'uuid'],
          ['position', 'smallint'],
          ['stop_id', 'text'],
          ['walk_minutes', 'smallint'],
          ['label', 'text'],
        ],
        places.map((p, i) => [deviceId, i, p.stop_id, p.walk_minutes, p.label]),
      );
    });
    return PlacesResponse.parse({ places });
  });
}
