import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ApiClientError, errorFromResponse, shouldRetryQuery } from './errors';
import { buildUrl, expectJson, send, type FetchFn } from './http';
import { BASE, json } from './testing';

async function rejection(promise: Promise<unknown>): Promise<ApiClientError> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof ApiClientError) return err;
    throw err;
  }
  throw new Error('expected the call to fail');
}

/** A fetch that never answers, failing only when its signal aborts (as real fetch does). */
const hanging: FetchFn = (_url, init) =>
  new Promise((_resolve, reject) => {
    if (init.signal?.aborted === true) reject(new DOMException('Aborted', 'AbortError'));
    init.signal?.addEventListener('abort', () => {
      reject(new DOMException('Aborted', 'AbortError'));
    });
  });

describe('buildUrl', () => {
  it('joins the base and an API path with one slash', () => {
    expect(buildUrl(BASE, '/v1/places')).toBe(`${BASE}/v1/places`);
    expect(buildUrl(`${BASE}/`, '/v1/places')).toBe(`${BASE}/v1/places`);
    expect(buildUrl(`${BASE}/api//`, '/v1/stops')).toBe(`${BASE}/api/v1/stops`);
  });

  it('refuses anything but HTTPS (CLAUDE.md §10.2), and a missing base', () => {
    expect(() => buildUrl('http://api.example.test', '/v1/places')).toThrow(ApiClientError);
    expect(() => buildUrl(undefined, '/v1/places')).toThrow(/No API base URL/);
    expect(() => buildUrl('', '/v1/places')).toThrow(/No API base URL/);
  });

  it('accepts only /v1/ paths', () => {
    expect(() => buildUrl(BASE, 'v1/places')).toThrow();
    expect(() => buildUrl(BASE, '/v2/places')).toThrow();
  });
});

describe('send', () => {
  it('sends JSON with the bearer token and reads the answer', async () => {
    let seen: RequestInit | undefined;
    const fetchFn: FetchFn = (_url, init) => {
      seen = init;
      return Promise.resolve(json(200, { ok: true }));
    };
    const raw = await send(fetchFn, BASE, {
      method: 'PUT',
      path: '/v1/places',
      body: { places: [] },
      secret: 's3cret',
    });
    expect(raw).toEqual({ status: 200, body: { ok: true }, unparsable: false });
    const headers = new Headers(seen?.headers);
    expect(headers.get('authorization')).toBe('Bearer s3cret');
    expect(headers.get('content-type')).toBe('application/json');
    expect(seen?.body).toBe('{"places":[]}');
  });

  it('sends no authorization or content type when there is no secret or body', async () => {
    let seen: RequestInit | undefined;
    const fetchFn: FetchFn = (_url, init) => {
      seen = init;
      return Promise.resolve(new Response(null, { status: 204 }));
    };
    expect(await send(fetchFn, BASE, { method: 'GET', path: '/v1/health' })).toEqual({
      status: 204,
      body: undefined,
      unparsable: false,
    });
    const headers = new Headers(seen?.headers);
    expect(headers.has('authorization')).toBe(false);
    expect(headers.has('content-type')).toBe(false);
    expect(seen?.body).toBeUndefined();
  });

  it('gives up after the timeout', async () => {
    const started = Date.now();
    const err = await rejection(
      send(hanging, BASE, { method: 'GET', path: '/v1/stops', timeoutMs: 30 }),
    );
    expect(err.kind).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('reports a cancel by the caller as aborted, not as a timeout or network failure', async () => {
    const controller = new AbortController();
    const pending = send(hanging, BASE, {
      method: 'GET',
      path: '/v1/stops',
      signal: controller.signal,
    });
    controller.abort();
    expect((await rejection(pending)).kind).toBe('aborted');

    const already = new AbortController();
    already.abort();
    expect(
      (
        await rejection(
          send(hanging, BASE, { method: 'GET', path: '/v1/x', signal: already.signal }),
        )
      ).kind,
    ).toBe('aborted');
  });

  it('reports a failed connection as network', async () => {
    const offline: FetchFn = () => Promise.reject(new TypeError('Network request failed'));
    expect((await rejection(send(offline, BASE, { method: 'GET', path: '/v1/x' }))).kind).toBe(
      'network',
    );
  });

  it('marks a body that is not JSON', async () => {
    const html: FetchFn = () =>
      Promise.resolve(new Response('<html>Bad gateway</html>', { status: 502 }));
    expect(await send(html, BASE, { method: 'GET', path: '/v1/x' })).toEqual({
      status: 502,
      body: undefined,
      unparsable: true,
    });
  });
});

describe('expectJson and error mapping', () => {
  it('maps a proxy error page to the status, not to a schema failure', () => {
    const err = errorFromResponse(502, undefined);
    expect(err).toMatchObject({ kind: 'http', status: 502, code: 'http_502' });
  });

  it('keeps the server code and message from the API error shape', () => {
    expect(
      errorFromResponse(429, { error: { code: 'rate_limited', message: 'Too many requests' } }),
    ).toMatchObject({
      kind: 'http',
      status: 429,
      code: 'rate_limited',
      message: 'Too many requests',
    });
  });

  it('does not treat a 2xx body that is not JSON as success', () => {
    expect(() =>
      expectJson({ status: 200, body: undefined, unparsable: true }, z.unknown()),
    ).toThrow(ApiClientError);
  });
});

describe('shouldRetryQuery', () => {
  const http = (status: number) => new ApiClientError('http', 'x', 'x', status);

  it('retries no answer and server errors, at most twice', () => {
    expect(shouldRetryQuery(0, new ApiClientError('network', 'network', 'x'))).toBe(true);
    expect(shouldRetryQuery(1, new ApiClientError('timeout', 'timeout', 'x'))).toBe(true);
    expect(shouldRetryQuery(0, http(503))).toBe(true);
    expect(shouldRetryQuery(2, http(503))).toBe(false);
  });

  it('never retries a client error, a rate limit, a cancel or a schema failure', () => {
    expect(shouldRetryQuery(0, http(400))).toBe(false);
    expect(shouldRetryQuery(0, http(429))).toBe(false);
    expect(shouldRetryQuery(0, http(499))).toBe(false);
    expect(shouldRetryQuery(0, new ApiClientError('aborted', 'aborted', 'x'))).toBe(false);
    expect(shouldRetryQuery(0, new ApiClientError('bad_response', 'bad_response', 'x', 200))).toBe(
      false,
    );
    expect(shouldRetryQuery(0, new Error('bug'))).toBe(false);
  });
});
