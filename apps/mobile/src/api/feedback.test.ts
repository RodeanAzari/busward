import type { FeedbackRequest } from '@busward/shared';
import { describe, expect, it } from 'vitest';
import { createApiClient } from './client';
import { ApiClientError } from './errors';
import { sendFeedback } from './feedback';
import { memorySecretStore } from './secret-store';
import { BASE, fakeServer, json, noContent, type Call } from './testing';

const PLAN = '0d1f6a6e-8c43-4f43-9b5a-2b6c2a9c3e11';

function setup(routes: (call: Call) => Response) {
  const server = fakeServer(routes);
  const client = createApiClient({
    baseUrl: BASE,
    fetch: server.fetch,
    secretStore: memorySecretStore(),
    device: { platform: 'ios', app_version: '0.1.0' },
  });
  const sent = () => server.calls.filter((c) => c.path !== '/v1/devices');
  return { client, sent };
}

async function rejection(promise: Promise<unknown>): Promise<ApiClientError> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof ApiClientError) return err;
    throw err;
  }
  throw new Error('expected the call to fail');
}

describe('feedback (§2.4 item 12)', () => {
  it('posts the plan and verdict in the body with the device secret, nothing in the URL', async () => {
    const { client, sent } = setup(() => noContent());
    await sendFeedback(client, { plan_id: PLAN, verdict: 'bus_never_came' });
    expect(sent().map((c) => [c.method, c.path, c.body])).toEqual([
      ['POST', '/v1/feedback', { plan_id: PLAN, verdict: 'bus_never_came' }],
    ]);
    expect(sent()[0]?.authorization?.startsWith('Bearer ')).toBe(true);
  });

  it('sends each of the four answers the server accepts', async () => {
    const { client, sent } = setup(() => noContent());
    for (const verdict of ['right', 'bus_late', 'bus_full', 'bus_never_came'] as const) {
      await sendFeedback(client, { plan_id: PLAN, verdict });
    }
    expect(sent().map((c) => (c.body as FeedbackRequest).verdict)).toEqual([
      'right',
      'bus_late',
      'bus_full',
      'bus_never_came',
    ]);
  });

  it('sends nothing for an unknown verdict or a malformed plan ID', async () => {
    const { client, sent } = setup(() => noContent());
    const badVerdict = { plan_id: PLAN, verdict: 'wrong' } as unknown as FeedbackRequest;
    expect((await rejection(sendFeedback(client, badVerdict))).kind).toBe('invalid_request');
    const badPlan = { plan_id: 'today', verdict: 'right' } as const;
    expect((await rejection(sendFeedback(client, badPlan))).kind).toBe('invalid_request');
    expect(sent()).toEqual([]);
  });

  it('reports a plan the server does not have as its 404', async () => {
    const { client } = setup(() =>
      json(404, { error: { code: 'not_found', message: 'Plan not found' } }),
    );
    const err = await rejection(sendFeedback(client, { plan_id: PLAN, verdict: 'right' }));
    expect([err.kind, err.code, err.status]).toEqual(['http', 'not_found', 404]);
  });
});
