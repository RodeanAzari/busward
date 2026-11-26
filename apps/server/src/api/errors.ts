import type { z } from 'zod';

/** An error whose status, code and message are safe to send as is (CLAUDE.md §7.2 shape). */
export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: string;
  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

/**
 * Parse request input with zod, or throw a 400 naming the invalid fields. Only field paths go
 * into the message, never the values sent (they may be schedule contents or secrets).
 */
export function parseRequest<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const fields = new Set(result.error.issues.map((i) => i.path.join('.') || '(body)'));
  throw new ApiError(400, 'invalid_request', `Invalid fields: ${[...fields].join(', ')}`);
}
