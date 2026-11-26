import type { z } from 'zod';
import { ApiClientError, errorFromResponse } from './errors';

/** The subset of `fetch` the client uses; tests pass a fake. */
export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

/** Default limit on a whole request, answer body included (CLAUDE.md §10.3 timeouts). */
export const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * Join the configured base URL and an API path. The base must be HTTPS (CLAUDE.md §10.2); the
 * path must be an absolute `/v1/...` path with any IDs already encoded.
 */
export function buildUrl(baseUrl: string | undefined, path: string): string {
  if (baseUrl === undefined || baseUrl === '') {
    throw new ApiClientError('not_configured', 'not_configured', 'No API base URL in this build');
  }
  if (!baseUrl.startsWith('https://')) {
    throw new ApiClientError('not_configured', 'not_configured', 'API base URL must use https');
  }
  if (!path.startsWith('/v1/')) throw new Error(`API path must start with /v1/: ${path}`);
  return baseUrl.replace(/\/+$/, '') + path;
}

/** A path segment from a value that may hold any character (e.g. an ID). */
export function segment(value: string): string {
  return encodeURIComponent(value);
}

export interface SendOptions {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  /** Sent as JSON. Already validated by the caller. */
  body?: unknown;
  /** Sent as `Authorization: Bearer`. Never logged or put in an error. */
  secret?: string;
  timeoutMs?: number;
  signal?: AbortSignal | undefined;
}

export interface RawResponse {
  status: number;
  /** The parsed JSON body; undefined when empty or not JSON. */
  body: unknown;
  /** True when a body was present but was not JSON. */
  unparsable: boolean;
}

/** One HTTP exchange, reading the whole body within the timeout. Throws only ApiClientError. */
export async function send(
  fetchFn: FetchFn,
  baseUrl: string | undefined,
  options: SendOptions,
): Promise<RawResponse> {
  const url = buildUrl(baseUrl, options.path);
  const controller = new AbortController();
  // An object, not a `let`: TypeScript cannot see the timer callback set it.
  const timeout = { fired: false };
  const timer = setTimeout(() => {
    timeout.fired = true;
    controller.abort();
  }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const outer = options.signal;
  const forwardAbort = () => {
    controller.abort();
  };
  if (outer?.aborted === true) controller.abort();
  outer?.addEventListener('abort', forwardAbort);

  const headers: Record<string, string> = { accept: 'application/json' };
  if (options.secret !== undefined) headers.authorization = `Bearer ${options.secret}`;
  if (options.body !== undefined) headers['content-type'] = 'application/json';

  try {
    const response = await fetchFn(url, {
      method: options.method,
      headers,
      signal: controller.signal,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const text = await response.text();
    if (text === '') return { status: response.status, body: undefined, unparsable: false };
    try {
      return { status: response.status, body: JSON.parse(text) as unknown, unparsable: false };
    } catch {
      return { status: response.status, body: undefined, unparsable: true };
    }
  } catch (err) {
    if (err instanceof ApiClientError) throw err;
    if (timeout.fired) throw new ApiClientError('timeout', 'timeout', 'The server took too long');
    if (outer?.aborted === true) throw new ApiClientError('aborted', 'aborted', 'Cancelled');
    throw new ApiClientError('network', 'network', 'Could not reach the server');
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', forwardAbort);
  }
}

/** A 2xx answer parsed with `schema`, or the matching error. */
export function expectJson<S extends z.ZodType>(raw: RawResponse, schema: S): z.output<S> {
  if (raw.status < 200 || raw.status > 299) throw errorFromResponse(raw.status, raw.body);
  const parsed = schema.safeParse(raw.body);
  if (raw.unparsable || !parsed.success) {
    throw new ApiClientError(
      'bad_response',
      'bad_response',
      'The server sent an unexpected answer',
      raw.status,
    );
  }
  return parsed.data;
}

/** A 2xx answer whose body is not used (204 No Content), or the matching error. */
export function expectSuccess(raw: RawResponse): void {
  if (raw.status < 200 || raw.status > 299) throw errorFromResponse(raw.status, raw.body);
}

/**
 * Validate a request body before sending, so a bug in the app fails here with the field paths
 * (never the values: they may be schedule contents) rather than as a 400 from the server.
 */
export function parseBody<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const fields = new Set(result.error.issues.map((i) => i.path.join('.') || '(body)'));
  throw new ApiClientError(
    'invalid_request',
    'invalid_request',
    `Invalid fields: ${[...fields].join(', ')}`,
  );
}
