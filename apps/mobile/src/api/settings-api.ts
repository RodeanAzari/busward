import { DeviceExport, PauseRequest, SettingsResponse } from '@busward/shared';
import type { ApiClient, CallOptions } from './client';
import { expectJson, parseBody } from './http';

// Pause and export (CLAUDE.md §2.4 item 8, §9 "User control"). Reading and saving settings
// are on the client itself (client.ts).

type Api = Pick<ApiClient, 'request'>;

/** POST /v1/pause: no alerts before `until` (they resume on it); null resumes now. */
export async function pause(
  api: Api,
  until: string | null,
  o?: CallOptions,
): Promise<SettingsResponse> {
  const body = parseBody(PauseRequest, { until });
  return expectJson(
    await api.request({ method: 'POST', path: '/v1/pause', body, ...o }),
    SettingsResponse,
  );
}

/** GET /v1/devices/me/export: everything the server holds for this device. */
export async function exportMyData(api: Api, o?: CallOptions): Promise<DeviceExport> {
  return expectJson(
    await api.request({ method: 'GET', path: '/v1/devices/me/export', ...o }),
    DeviceExport,
  );
}
