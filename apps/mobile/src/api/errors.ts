import { ErrorResponse } from '@busward/shared';

/**
 * Why a call failed:
 * - `http`: the server answered with an error status; `code` is its `{ error: { code } }`.
 * - `network`: no answer (offline, DNS, TLS). `timeout`: no answer in time.
 * - `aborted`: the caller cancelled (e.g. TanStack Query dropped the query).
 * - `bad_response`: an answer that does not match the API schema (a server or proxy bug).
 * - `invalid_request`: the app tried to send something the API would reject; nothing was sent.
 * - `not_configured`: this build has no API base URL (BUSTLE_API_URL unset).
 */
export type ApiErrorKind =
  | 'http'
  | 'network'
  | 'timeout'
  | 'aborted'
  | 'bad_response'
  | 'invalid_request'
  | 'not_configured';

/**
 * The one error type the API client throws. Messages never contain the device secret or any
 * request or response body (CLAUDE.md §8 logging), so they are safe to report to Sentry.
 */
export class ApiClientError extends Error {
  readonly kind: ApiErrorKind;
  /** HTTP status for `http` and `bad_response`; null when there was no answer. */
  readonly status: number | null;
  /** The server's error code for `http` (e.g. "unknown_stop", "rate_limited"); else the kind. */
  readonly code: string;

  constructor(kind: ApiErrorKind, code: string, message: string, status: number | null = null) {
    super(message);
    this.name = 'ApiClientError';
    this.kind = kind;
    this.code = code;
    this.status = status;
  }
}

/**
 * Turn an error status and its (already JSON-parsed, possibly undefined) body into an error. A
 * body without the API's error shape still gives an `http` error with code `http_<status>`, so a
 * proxy's HTML 502 page is reported by status rather than as a schema failure.
 */
export function errorFromResponse(status: number, body: unknown): ApiClientError {
  const parsed = ErrorResponse.safeParse(body);
  if (parsed.success) {
    return new ApiClientError('http', parsed.data.error.code, parsed.data.error.message, status);
  }
  return new ApiClientError('http', `http_${String(status)}`, `HTTP ${String(status)}`, status);
}

/** Retry a failed query only when trying again can help: no answer, or a 5xx. Never a 4xx. */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (failureCount >= 2) return false;
  if (!(error instanceof ApiClientError)) return false;
  if (error.kind === 'network' || error.kind === 'timeout') return true;
  return error.kind === 'http' && error.status !== null && error.status >= 500;
}
