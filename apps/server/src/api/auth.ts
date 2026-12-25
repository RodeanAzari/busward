// Device bearer secrets (CLAUDE.md §10.3). The secret is "<device id>.<256 random bits>": the
// id finds the row, then the SHA-256 of the whole secret is compared in constant time. Only
// the hash is stored; the secret is shown once, at creation.

import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type pg from 'pg';
import type { Clock } from '@busward/shared';
import { ApiError } from './errors.ts';

const SECRET =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.[A-Za-z0-9_-]{43}$/;

export function hashSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

export function issueSecret(): { deviceId: string; secret: string; secretHash: string } {
  const deviceId = randomUUID();
  const secret = `${deviceId}.${randomBytes(32).toString('base64url')}`;
  return { deviceId, secret, secretHash: hashSecret(secret) };
}

/** True when `secret` hashes to `storedHash` (hex), compared in constant time. */
export function secretMatches(secret: string, storedHash: string): boolean {
  const given = createHash('sha256').update(secret).digest();
  const stored = Buffer.from(storedHash, 'hex');
  return stored.length === given.length && timingSafeEqual(given, stored);
}

const authenticated = new WeakMap<FastifyRequest, string>();

/** The device that sent an authenticated request. Throws if used on a route without auth. */
export function deviceIdOf(request: FastifyRequest): string {
  const id = authenticated.get(request);
  if (id === undefined) throw new Error('deviceIdOf used on an unauthenticated route');
  return id;
}

/** last_seen_at (for the 180-day inactivity purge, §9) is refreshed at most this often. */
const LAST_SEEN_RESOLUTION_MS = 60 * 60 * 1000;

const unauthorized = () => new ApiError(401, 'unauthorized', 'Missing or invalid device secret');

/** onRequest hook: accept only `Authorization: Bearer <secret>` of an existing device. */
export function authenticate(pool: pg.Pool, clock: Clock) {
  return async (request: FastifyRequest): Promise<void> => {
    const header = request.headers.authorization;
    const secret = header?.startsWith('Bearer ') === true ? header.slice(7) : undefined;
    const deviceId = secret === undefined ? undefined : SECRET.exec(secret)?.[1];
    if (secret === undefined || deviceId === undefined) throw unauthorized();

    const res = await pool.query<{ secret_hash: string; last_seen_ms: string }>(
      `select secret_hash, (extract(epoch from last_seen_at) * 1000)::bigint::text as last_seen_ms
         from devices where id = $1`,
      [deviceId],
    );
    const row = res.rows[0];
    if (row === undefined || !secretMatches(secret, row.secret_hash)) throw unauthorized();

    const now = clock();
    if (now.epochMilliseconds - Number(row.last_seen_ms) >= LAST_SEEN_RESOLUTION_MS) {
      await pool.query('update devices set last_seen_at = $2 where id = $1', [
        deviceId,
        now.toString(),
      ]);
    }
    authenticated.set(request, deviceId);
  };
}
