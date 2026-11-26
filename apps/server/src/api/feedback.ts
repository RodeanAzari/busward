import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { FeedbackRequest } from '@bustle/shared';
import { deviceIdOf } from './auth.ts';
import type { ApiDeps } from './deps.ts';
import { parseRequest } from './errors.ts';

export function feedbackRoutes(app: FastifyInstance, deps: ApiDeps): void {
  // "Was this alert right?" One answer per plan per device; a second tap replaces the first.
  // TODO(M4): once commute_plans exists, answer 404 unless plan_id belongs to this device.
  app.post('/v1/feedback', async (request, reply) => {
    const body = parseRequest(FeedbackRequest, request.body);
    await deps.pool.query(
      `insert into feedback (id, device_id, plan_id, verdict, created_at)
       values ($1, $2, $3, $4, $5)
       on conflict (device_id, plan_id)
       do update set verdict = excluded.verdict, created_at = excluded.created_at`,
      [randomUUID(), deviceIdOf(request), body.plan_id, body.verdict, deps.clock().toString()],
    );
    return reply.code(204).send();
  });
}
