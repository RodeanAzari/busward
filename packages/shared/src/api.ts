import { z } from 'zod';

/** Every API error has this shape (CLAUDE.md §7.2). Never includes stack traces or internal IDs. */
export const ErrorResponse = z.strictObject({
  error: z.strictObject({
    code: z.string(),
    message: z.string(),
  }),
});
export type ErrorResponse = z.infer<typeof ErrorResponse>;

export const HealthResponse = z.strictObject({
  status: z.literal('ok'),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

/**
 * Feed freshness and static feed version (CLAUDE.md §7.2, §5.5).
 * `static_feed_version` is the loaded version in force today (America/Toronto); null when none
 * covers today or it could not be read. Null always means "unknown", never "fine".
 */
export const StatusResponse = z.strictObject({
  database: z.enum(['ok', 'unreachable']),
  static_feed_version: z.string().nullable(),
  realtime_feed_age_seconds: z.number().int().nonnegative().nullable(),
});
export type StatusResponse = z.infer<typeof StatusResponse>;
