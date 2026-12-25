import { Skip, SkipRequest, SkipsResponse } from '@busward/shared';
import type { ApiClient, CallOptions } from './client';
import { expectJson, expectSuccess, parseBody } from './http';

// Skips (CLAUDE.md §2.4 item 8, §7.2): "skip this class on a date" and "skip a whole day",
// and undoing either. The pause lives with settings (settings-api.ts): it changes settings.

type Api = Pick<ApiClient, 'request'>;

/** GET /v1/skips: skips from today (Toronto) on. */
export async function getSkips(api: Api, o?: CallOptions): Promise<SkipsResponse> {
  return expectJson(await api.request({ method: 'GET', path: '/v1/skips', ...o }), SkipsResponse);
}

/** POST /v1/skips. An existing skip is kept (200); a new one is 201. Both return the skip. */
export async function addSkip(api: Api, body: SkipRequest, o?: CallOptions): Promise<Skip> {
  const parsed = parseBody(SkipRequest, body);
  return expectJson(
    await api.request({ method: 'POST', path: '/v1/skips', body: parsed, ...o }),
    Skip,
  );
}

/** DELETE /v1/skips: undo. The body names the skip (no schedule data in the URL, §7.2). */
export async function removeSkip(api: Api, body: SkipRequest, o?: CallOptions): Promise<void> {
  const parsed = parseBody(SkipRequest, body);
  expectSuccess(await api.request({ method: 'DELETE', path: '/v1/skips', body: parsed, ...o }));
}
