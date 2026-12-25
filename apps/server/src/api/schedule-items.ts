import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  MAX_SCHEDULE_ITEMS,
  ScheduleItem,
  ScheduleItemInput,
  ScheduleItemsResponse,
} from '@busward/shared';
import { deviceIdOf } from './auth.ts';
import { inTransaction, type ApiDeps } from './deps.ts';
import { ApiError, parseRequest } from './errors.ts';

// Column list aliased to the API field names, so rows parse straight into ScheduleItem.
export const SCHEDULE_ITEM_COLUMNS = `id, label, building_code, room, weekdays, start_secs, end_secs,
  first_date::text as first_date, last_date::text as last_date, interval_weeks,
  exdates::text[] as exdates, kind`;

const notFound = () => new ApiError(404, 'not_found', 'Not found');

/** The :id path parameter; a malformed id is simply not found. */
function itemId(request: FastifyRequest): string {
  const parsed = z.strictObject({ id: z.uuid() }).safeParse(request.params);
  if (!parsed.success) throw notFound();
  return parsed.data.id;
}

function values(item: z.output<typeof ScheduleItemInput>): unknown[] {
  return [
    item.label,
    item.building_code,
    item.room,
    item.weekdays,
    item.start_secs,
    item.end_secs,
    item.first_date,
    item.last_date,
    item.interval_weeks,
    item.exdates,
    item.kind,
  ];
}

export function scheduleItemRoutes(app: FastifyInstance, deps: ApiDeps): void {
  app.get('/v1/schedule-items', async (request) => {
    const res = await deps.pool.query(
      `select ${SCHEDULE_ITEM_COLUMNS} from schedule_items where device_id = $1 order by start_secs, id`,
      [deviceIdOf(request)],
    );
    return ScheduleItemsResponse.parse({ items: res.rows });
  });

  app.post('/v1/schedule-items', async (request, reply) => {
    const deviceId = deviceIdOf(request);
    const item = parseRequest(ScheduleItemInput, request.body);
    const row = await inTransaction(deps.pool, async (client) => {
      // Lock the device so concurrent creates cannot both pass the count check.
      await client.query('select 1 from devices where id = $1 for update', [deviceId]);
      const count = await client.query<{ n: number }>(
        'select count(*)::int as n from schedule_items where device_id = $1',
        [deviceId],
      );
      if ((count.rows[0]?.n ?? 0) >= MAX_SCHEDULE_ITEMS) {
        throw new ApiError(
          409,
          'limit_reached',
          `At most ${String(MAX_SCHEDULE_ITEMS)} schedule items`,
        );
      }
      const res = await client.query(
        `insert into schedule_items (id, device_id, label, building_code, room, weekdays,
           start_secs, end_secs, first_date, last_date, interval_weeks, exdates, kind)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) returning ${SCHEDULE_ITEM_COLUMNS}`,
        [randomUUID(), deviceId, ...values(item)],
      );
      return res.rows[0] as unknown;
    });
    return reply.code(201).send(ScheduleItem.parse(row));
  });

  app.put('/v1/schedule-items/:id', async (request) => {
    const id = itemId(request);
    const item = parseRequest(ScheduleItemInput, request.body);
    const res = await deps.pool.query(
      `update schedule_items set label = $3, building_code = $4, room = $5, weekdays = $6,
              start_secs = $7, end_secs = $8, first_date = $9, last_date = $10,
              interval_weeks = $11, exdates = $12, kind = $13
        where id = $1 and device_id = $2 returning ${SCHEDULE_ITEM_COLUMNS}`,
      [id, deviceIdOf(request), ...values(item)],
    );
    if (res.rows[0] === undefined) throw notFound();
    return ScheduleItem.parse(res.rows[0]);
  });

  app.delete('/v1/schedule-items/:id', async (request, reply) => {
    const res = await deps.pool.query(
      'delete from schedule_items where id = $1 and device_id = $2',
      [itemId(request), deviceIdOf(request)],
    );
    if (res.rowCount === 0) throw notFound();
    return reply.code(204).send();
  });
}
