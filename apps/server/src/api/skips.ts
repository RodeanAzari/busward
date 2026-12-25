// "Skip today", "skip this class this week" and skipping one commute (CLAUDE.md §2.4 item 8).
// The skips table is what the planner reads; a commute's SKIPPED state stops the live monitor.
// Every write here triggers a re-plan of today (app.ts), which deletes skipped commutes whose
// classes are skipped and never turns a SKIPPED row back into a planned one.

import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import {
  SkipPlanResponse,
  SkipRequest,
  SkipsResponse,
  transitDate,
  type Skip,
} from '@busward/shared';
import { blockItemIds } from '../engine/plan-device.ts';
import { deviceIdOf } from './auth.ts';
import { inTransaction, type ApiDeps } from './deps.ts';
import { ApiError, parseRequest } from './errors.ts';

/** A commute may be skipped until the "leave now" alert has gone out. */
const SKIPPABLE = ['PLANNED', 'MONITORING', 'HEADS_UP_SENT', 'NO_ROUTE', 'REPLANNED', 'SKIPPED'];
/** States a skip moves to SKIPPED (an already SKIPPED row stays as it is). */
const LIVE = SKIPPABLE.filter((s) => s !== 'SKIPPED');

const notFound = (what: string) => new ApiError(404, 'not_found', `${what} not found`);

function planId(request: FastifyRequest): string {
  const parsed = z.strictObject({ id: z.uuid() }).safeParse(request.params);
  if (!parsed.success) throw notFound('Plan');
  return parsed.data.id;
}

/** Today (Toronto) up to one year ahead. */
function checkDate(date: string, today: Temporal.PlainDate): void {
  const d = Temporal.PlainDate.from(date);
  const latest = today.add({ years: 1 });
  if (Temporal.PlainDate.compare(d, today) < 0 || Temporal.PlainDate.compare(d, latest) > 0) {
    throw new ApiError(
      400,
      'invalid_request',
      'Invalid fields: date (must be today or later, within one year)',
    );
  }
}

/** Insert skips (existing ones are kept) and mark the commutes they cover SKIPPED. */
async function addSkips(
  client: pg.PoolClient,
  deviceId: string,
  date: string,
  itemIds: readonly (string | null)[],
  now: string,
): Promise<number> {
  let inserted = 0;
  for (const itemId of itemIds) {
    const res = await client.query(
      `insert into skips (device_id, date, item_id, created_at) values ($1, $2, $3, $4)
       on conflict on constraint skips_device_date_item do nothing`,
      [deviceId, date, itemId, now],
    );
    inserted += res.rowCount ?? 0;
  }
  const wholeDay = itemIds.includes(null);
  await client.query(
    `update commute_plans set state = 'SKIPPED', updated_at = $5
      where device_id = $1 and service_date = $2 and state = any($3::text[])
        and ($4::boolean or item_id = any($6::uuid[]))`,
    [deviceId, date, LIVE, wholeDay, now, itemIds.filter((i) => i !== null)],
  );
  return inserted;
}

export function skipRoutes(app: FastifyInstance, deps: ApiDeps): void {
  // Skip one commute (§7.2). Outbound: the student is not going in for that campus block, so
  // every class in the block is skipped for that date (which also removes the trip home).
  // Return: only the trip home is skipped; the classes and the outbound stay.
  app.post('/v1/plans/:id/skip', async (request) => {
    const id = planId(request);
    const deviceId = deviceIdOf(request);
    const res = await deps.pool.query<{
      service_date: string;
      kind: 'outbound' | 'return';
      item_id: string;
      state: string;
    }>(
      `select service_date::text as service_date, kind, item_id, state from commute_plans
        where id = $1 and device_id = $2`,
      [id, deviceId],
    );
    const plan = res.rows[0];
    if (plan === undefined) throw notFound('Plan');
    const today = transitDate(deps.clock());
    const date = Temporal.PlainDate.from(plan.service_date);
    const tooLate = () =>
      new ApiError(409, 'too_late', 'This commute has already started or ended');
    if (!SKIPPABLE.includes(plan.state) || Temporal.PlainDate.compare(date, today) < 0) {
      throw tooLate();
    }
    const itemIds =
      plan.kind === 'outbound' ? await blockItemIds(deps.pool, deviceId, date, plan.item_id) : [];
    const now = deps.clock().toString();
    await inTransaction(deps.pool, async (client) => {
      // Re-checked under the transaction: the monitor may have sent "leave now" meanwhile.
      const marked = await client.query(
        `update commute_plans set state = 'SKIPPED', updated_at = $3
          where id = $1 and device_id = $2 and state = any($4::text[])`,
        [id, deviceId, now, SKIPPABLE],
      );
      if (marked.rowCount === 0) throw tooLate();
      await addSkips(client, deviceId, plan.service_date, itemIds, now);
    });
    const skips: Skip[] = itemIds.map((i) => ({ date: plan.service_date, item_id: i }));
    return SkipPlanResponse.parse({ id, state: 'SKIPPED', skips });
  });

  // Skip a whole date, or one class on one date ("skip this class this week": the app sends
  // the date of the next occurrence).
  app.post('/v1/skips', async (request, reply) => {
    const deviceId = deviceIdOf(request);
    const body = parseRequest(SkipRequest, request.body);
    checkDate(body.date, transitDate(deps.clock()));
    if (body.item_id !== null) {
      const owned = await deps.pool.query(
        'select 1 from schedule_items where id = $1 and device_id = $2',
        [body.item_id, deviceId],
      );
      if (owned.rows.length === 0) throw notFound('Schedule item');
    }
    const inserted = await inTransaction(deps.pool, (client) =>
      addSkips(client, deviceId, body.date, [body.item_id], deps.clock().toString()),
    );
    const skip: Skip = { date: body.date, item_id: body.item_id };
    return reply.code(inserted > 0 ? 201 : 200).send(skip);
  });

  app.get('/v1/skips', async (request) => {
    const res = await deps.pool.query<Skip>(
      `select date::text as date, item_id from skips where device_id = $1 and date >= $2
        order by date, item_id nulls first`,
      [deviceIdOf(request), transitDate(deps.clock()).toString()],
    );
    return SkipsResponse.parse({ skips: res.rows });
  });

  // Undo a skip. The body names it (no schedule data in the URL, §7.2).
  app.delete('/v1/skips', async (request, reply) => {
    const deviceId = deviceIdOf(request);
    const body = parseRequest(SkipRequest, request.body);
    await inTransaction(deps.pool, async (client) => {
      const res = await client.query(
        `delete from skips where device_id = $1 and date = $2 and item_id is not distinct from $3`,
        [deviceId, body.date, body.item_id],
      );
      if (res.rowCount === 0) throw notFound('Skip');
      // Commutes this skip marked: deleted, so the re-plan creates them afresh.
      await client.query(
        `delete from commute_plans where device_id = $1 and service_date = $2
            and state = 'SKIPPED' and ($3::uuid is null or item_id = $3)`,
        [deviceId, body.date, body.item_id],
      );
    });
    return reply.code(204).send();
  });
}
