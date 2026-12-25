import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { FeedbackRequest } from '@busward/shared';
import { deviceIdOf } from './auth.ts';
import type { ApiDeps } from './deps.ts';
import { ApiError, parseRequest } from './errors.ts';

export function feedbackRoutes(app: FastifyInstance, deps: ApiDeps): void {
  // "Was this alert right?" One answer per plan per device; a second tap replaces the first.
  app.post('/v1/feedback', async (request, reply) => {
    const body = parseRequest(FeedbackRequest, request.body);
    const deviceId = deviceIdOf(request);
    // Another device's plan and a plan that does not exist look the same (§10.3).
    const owned = await deps.pool.query(
      'select 1 from commute_plans where id = $1 and device_id = $2',
      [body.plan_id, deviceId],
    );
    if (owned.rows.length === 0) throw new ApiError(404, 'not_found', 'Plan not found');
    await deps.pool.query(
      `insert into feedback (id, device_id, plan_id, verdict, created_at)
       values ($1, $2, $3, $4, $5)
       on conflict (device_id, plan_id)
       do update set verdict = excluded.verdict, created_at = excluded.created_at`,
      [randomUUID(), deviceId, body.plan_id, body.verdict, deps.clock().toString()],
    );
    return reply.code(204).send();
  });
}
