// Logger options for the server process: the API and every worker log through this logger.

import { stdSerializers, type Level, type LoggerOptions } from 'pino';

/**
 * Error fields kept in logs. pino's default serializer copies every enumerable field, and a
 * Postgres error carries `detail` ("Failing row contains (…)", "Key (…)=(…)"), `where` and
 * `internalQuery`, which can hold a schedule label or room (§10.4: never labels in logs).
 * Keep only what identifies the error; Postgres messages name columns and constraints, not
 * row values.
 */
const SAFE_ERROR_FIELDS = [
  'type',
  'message',
  'stack',
  'code',
  'statusCode',
  'severity',
  'routine',
  'schema',
  'table',
  'column',
  'constraint',
  'dataType',
] as const;

/** pino's error serializer, reduced to SAFE_ERROR_FIELDS (recursively for aggregate errors). */
export function safeErrorSerializer(err: unknown): unknown {
  // Returns anything that is not error-like unchanged.
  const serialized: unknown = stdSerializers.err(err as Error);
  if (typeof serialized !== 'object' || serialized === null) return serialized;
  const source = serialized as Record<string, unknown>;
  const safe: Record<string, unknown> = {};
  for (const key of SAFE_ERROR_FIELDS) {
    if (source[key] !== undefined) safe[key] = source[key];
  }
  if (Array.isArray(source.aggregateErrors)) {
    safe.aggregateErrors = source.aggregateErrors.map(safeErrorSerializer);
  }
  return safe;
}

export function loggerOptions(level: Level) {
  return {
    level,
    redact: ['req.headers.authorization'],
    serializers: {
      // Fastify types this as Error in, error object out; pino passes whatever was logged as
      // `err`, which safeErrorSerializer accepts, so its honest unknown types are narrowed here.
      err: safeErrorSerializer as (err: Error) => { type: string; message: string; stack: string },
    },
  } satisfies LoggerOptions;
}
