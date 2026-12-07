import { z } from 'zod';
import type { ApiClient } from './client';
import { ApiClientError } from './errors';
import { parseBody, segment } from './http';

// POST /v1/plans/:id/position (founder decision 2026-12-07: live re-planning on trips). The
// body is the phone's position; it never goes in the URL (§7.2), a log, an error message or the
// query cache. Called directly, not through useMutation, whose cache would keep the body.

/**
 * The request body, as agreed with the server. Defined here until the server's schema is in
 * packages/shared; switch to that one when both are merged.
 */
export const PositionRequest = z.strictObject({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  accuracy_m: z.number().nonnegative(),
  recorded_at: z.iso.datetime(),
});
export type PositionRequest = z.infer<typeof PositionRequest>;

/**
 * - `accepted`: 2xx; the server may have re-planned, so refetch today.
 * - `stop`: 404 (no such plan) or 409 (outside the trip window): send nothing more for this plan.
 * - `rate_limited`: 429: wait before trying again.
 * - `rejected`: another 4xx (e.g. the point was too old): drop this point; the next may work.
 * - `failed`: no answer, or a 5xx: try again with a later point.
 */
export type PositionOutcome = 'accepted' | 'stop' | 'rate_limited' | 'rejected' | 'failed';

type Api = Pick<ApiClient, 'request'>;

export async function sendPosition(
  api: Api,
  planId: string,
  body: PositionRequest,
): Promise<PositionOutcome> {
  try {
    const parsed = parseBody(PositionRequest, body);
    const raw = await api.request({
      method: 'POST',
      path: `/v1/plans/${segment(planId)}/position`,
      body: parsed,
    });
    return outcomeOf(raw.status);
  } catch (error) {
    // A point the API would refuse (e.g. no accuracy) was not sent. Other ApiClientErrors mean
    // no usable answer. Anything else is a bug and is thrown.
    if (error instanceof ApiClientError) {
      return error.kind === 'invalid_request' ? 'rejected' : 'failed';
    }
    throw error;
  }
}

export function outcomeOf(status: number): PositionOutcome {
  if (status >= 200 && status <= 299) return 'accepted';
  if (status === 404 || status === 409) return 'stop';
  if (status === 429) return 'rate_limited';
  if (status >= 400 && status <= 499) return 'rejected';
  return 'failed';
}
