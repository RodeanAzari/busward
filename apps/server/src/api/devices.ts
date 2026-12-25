import type { FastifyInstance } from 'fastify';
import { CreateDeviceRequest, CreateDeviceResponse, PushTokenRequest } from '@busward/shared';
import { deviceIdOf, issueSecret } from './auth.ts';
import type { ApiDeps } from './deps.ts';
import { parseRequest } from './errors.ts';

/** POST /v1/devices. Registered outside the authenticated scope. */
export function createDeviceRoute(app: FastifyInstance, deps: ApiDeps): void {
  app.post('/v1/devices', async (request, reply) => {
    const body = parseRequest(CreateDeviceRequest, request.body);
    const { deviceId, secret, secretHash } = issueSecret();
    // The settings row is created with the device, so it always exists (defaults, §5.1).
    await deps.pool.query(
      `with d as (
         insert into devices (id, secret_hash, platform, app_version, created_at, last_seen_at)
         values ($1, $2, $3, $4, $5, $5) returning id
       )
       insert into settings (device_id) select id from d`,
      [deviceId, secretHash, body.platform, body.app_version, deps.clock().toString()],
    );
    return reply.code(201).send(CreateDeviceResponse.parse({ device_id: deviceId, secret }));
  });
}

/** Routes on the authenticated device itself. */
export function deviceRoutes(app: FastifyInstance, deps: ApiDeps): void {
  app.put('/v1/devices/me/push-token', async (request, reply) => {
    const body = parseRequest(PushTokenRequest, request.body);
    // A token belongs to one phone, so it can belong to one device: take it from any other
    // (e.g. the install before a reinstall), or that phone gets every alert twice. One
    // statement, so one transaction (founder decision 2026-11-25, Q16).
    await deps.pool.query(
      `with moved as (
         update devices set push_token = null where push_token = $2 and id <> $1
       )
       update devices set push_token = $2, platform = $3 where id = $1`,
      [deviceIdOf(request), body.push_token, body.platform],
    );
    return reply.code(204).send();
  });

  // Immediate and complete: every user table cascades from devices (§9, §8).
  app.delete('/v1/devices/me', async (request, reply) => {
    await deps.pool.query('delete from devices where id = $1', [deviceIdOf(request)]);
    return reply.code(204).send();
  });
}
