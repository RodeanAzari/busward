import { FeedbackRequest } from '@busward/shared';
import type { ApiClient, CallOptions } from './client';
import { expectSuccess, parseBody } from './http';

// "Was this alert right?" (CLAUDE.md §2.4 item 12, §7.2). One answer per plan: the server
// replaces an earlier answer for the same plan.

type Api = Pick<ApiClient, 'request'>;

/** POST /v1/feedback. The plan and verdict go in the body, never the URL (§7.2). */
export async function sendFeedback(
  api: Api,
  body: FeedbackRequest,
  o?: CallOptions,
): Promise<void> {
  const parsed = parseBody(FeedbackRequest, body);
  expectSuccess(await api.request({ method: 'POST', path: '/v1/feedback', body: parsed, ...o }));
}
