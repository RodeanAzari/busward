import type { FastifyInstance } from 'fastify';
import { PauseRequest, SettingsResponse, SettingsUpdate, transitDate } from '@busward/shared';
import { deviceIdOf } from './auth.ts';
import type { ApiDeps } from './deps.ts';
import { ApiError, parseRequest } from './errors.ts';

/** A pause may be set at most this far ahead (a little over a year). */
const MAX_PAUSE_DAYS = 400;

export const SETTINGS_COLUMNS = `arrive_buffer_min, heads_up_min, home_gap_min, quiet_start_secs, quiet_end_secs,
  show_class_names, paused_until::text as paused_until`;

export interface SettingsRow {
  arrive_buffer_min: number;
  heads_up_min: number;
  home_gap_min: number;
  quiet_start_secs: number | null;
  quiet_end_secs: number | null;
  show_class_names: boolean;
  paused_until: string | null;
}

export function settingsResponse(row: SettingsRow | undefined): SettingsResponse {
  // Every device gets its settings row in the same statement that creates it.
  if (row === undefined) throw new Error('settings row missing for an authenticated device');
  return SettingsResponse.parse({
    arrive_buffer_min: row.arrive_buffer_min,
    heads_up_min: row.heads_up_min,
    home_gap_min: row.home_gap_min,
    quiet_hours:
      row.quiet_start_secs === null || row.quiet_end_secs === null
        ? null
        : { start_secs: row.quiet_start_secs, end_secs: row.quiet_end_secs },
    show_class_names: row.show_class_names,
    paused_until: row.paused_until,
  });
}

export function settingsRoutes(app: FastifyInstance, deps: ApiDeps): void {
  app.get('/v1/settings', async (request) => {
    const res = await deps.pool.query<SettingsRow>(
      `select ${SETTINGS_COLUMNS} from settings where device_id = $1`,
      [deviceIdOf(request)],
    );
    return settingsResponse(res.rows[0]);
  });

  app.put('/v1/settings', async (request) => {
    const body = parseRequest(SettingsUpdate, request.body);
    const res = await deps.pool.query<SettingsRow>(
      `update settings set arrive_buffer_min = $2, heads_up_min = $3, home_gap_min = $4,
              quiet_start_secs = $5, quiet_end_secs = $6, show_class_names = $7
        where device_id = $1 returning ${SETTINGS_COLUMNS}`,
      [
        deviceIdOf(request),
        body.arrive_buffer_min,
        body.heads_up_min,
        body.home_gap_min,
        body.quiet_hours?.start_secs ?? null,
        body.quiet_hours?.end_secs ?? null,
        body.show_class_names,
      ],
    );
    return settingsResponse(res.rows[0]);
  });

  // "Pause until <date>" (§2.4 item 8): alerts resume on `until`. null resumes now.
  app.post('/v1/pause', async (request) => {
    const { until } = parseRequest(PauseRequest, request.body);
    if (until !== null) {
      const today = transitDate(deps.clock());
      const date = Temporal.PlainDate.from(until);
      const latest = today.add({ days: MAX_PAUSE_DAYS });
      if (
        Temporal.PlainDate.compare(date, today) <= 0 ||
        Temporal.PlainDate.compare(date, latest) > 0
      ) {
        throw new ApiError(
          400,
          'invalid_request',
          `Invalid fields: until (must be after today and within ${String(MAX_PAUSE_DAYS)} days)`,
        );
      }
    }
    const res = await deps.pool.query<SettingsRow>(
      `update settings set paused_until = $2 where device_id = $1 returning ${SETTINGS_COLUMNS}`,
      [deviceIdOf(request), until],
    );
    return settingsResponse(res.rows[0]);
  });
}
