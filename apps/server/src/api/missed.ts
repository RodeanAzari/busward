import type { FastifyInstance } from 'fastify';
import { MissedResponse } from '@busward/shared';
import { z } from 'zod';
import type { Monitor } from '../engine/monitor-loop.ts';
import { deviceIdOf } from './auth.ts';
import type { ApiDeps } from './deps.ts';
import { ApiError, parseRequest } from './errors.ts';

export interface MissedDeps {
  /** The live monitor; absent in processes that do not run it (then the route says so). */
  monitor?: Pick<Monitor, 'missed'>;
}

export function missedRoutes(app: FastifyInstance, deps: ApiDeps & MissedDeps): void {
  // "I missed it" (CLAUDE.md §5.3): promote the backup or search again from now, and send one
  // update. Another device's plan and a plan that does not exist look the same (§10.3).
  app.post('/v1/plans/:id/missed', async (request) => {
    const { id } = parseRequest(z.strictObject({ id: z.uuid() }), request.params);
    const deviceId = deviceIdOf(request);
    const owned = await deps.pool.query(
      'select 1 from commute_plans where id = $1 and device_id = $2',
      [id, deviceId],
    );
    if (owned.rows.length === 0) throw new ApiError(404, 'not_found', 'Plan not found');
    if (deps.monitor === undefined) {
      throw new ApiError(503, 'monitor_unavailable', 'Live alerts are not running');
    }
    const r = await deps.monitor.missed(deviceId, id);
    if (r.status === 'not_found') throw new ApiError(404, 'not_found', 'Plan not found');
    if (r.status === 'conflict') {
      throw new ApiError(409, 'plan_changed', 'The plan changed; try again');
    }
    return MissedResponse.parse({ id, state: r.state, leave_at: r.leaveAt });
  });
}
