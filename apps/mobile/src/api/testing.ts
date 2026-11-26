import { randomBytes, randomUUID } from 'node:crypto';
import type { FetchFn } from './http';

// A fake of the API's device auth for client tests: issues secrets shaped like the server's
// ("<uuid>.<43 base64url chars>", apps/server/src/api/auth.ts) and answers 401 with the
// server's error body for a secret it does not hold.

export interface Call {
  method: string;
  path: string;
  authorization: string | undefined;
  body: unknown;
}

type Handler = (call: Call) => Response | Promise<Response>;

export const BASE = 'https://api.example.test';

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export const noContent = () => new Response(null, { status: 204 });

export const unauthorized = () =>
  json(401, { error: { code: 'unauthorized', message: 'Missing or invalid device secret' } });

export function fakeServer(routes: Handler = () => noContent()) {
  const calls: Call[] = [];
  const valid = new Set<string>();
  let registrations = 0;

  const fetch: FetchFn = async (url, init) => {
    if (!url.startsWith(`${BASE}/v1/`)) throw new Error(`unexpected URL ${url}`);
    const headers = new Headers(init.headers);
    const call: Call = {
      method: init.method ?? 'GET',
      path: url.slice(BASE.length),
      authorization: headers.get('authorization') ?? undefined,
      body: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
    };
    calls.push(call);
    // Let concurrent callers interleave as they would on a real network.
    await new Promise((r) => setTimeout(r, 1));
    if (call.method === 'POST' && call.path === '/v1/devices') {
      registrations += 1;
      const secret = `${randomUUID()}.${randomBytes(32).toString('base64url')}`;
      valid.add(secret);
      return json(201, { device_id: secret.slice(0, 36), secret });
    }
    const secret = call.authorization?.replace(/^Bearer /, '');
    if (secret === undefined || !valid.has(secret)) return unauthorized();
    return routes(call);
  };

  return {
    fetch,
    calls,
    /** Make the server forget a device, as the retention job or a deletion would. */
    revoke: (secret: string) => valid.delete(secret),
    accept: (secret: string) => valid.add(secret),
    registrations: () => registrations,
  };
}
