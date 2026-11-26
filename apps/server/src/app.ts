import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { HealthResponse, StatusResponse, type ErrorResponse } from '@bustle/shared';

export interface AppDeps {
  /** Resolves true when the database answers; may throw. */
  checkDatabase: () => Promise<boolean>;
  /** feed_version of the static feed in force today, or null if none is loaded; may throw. */
  staticFeedVersion: () => Promise<string | null>;
  /** Seconds since the latest real-time feed's header time; null if none received or not polling. */
  realtimeFeedAgeSeconds: () => number | null;
  logger?: FastifyServerOptions['logger'];
}

const BODY_LIMIT_BYTES = 64 * 1024; // CLAUDE.md §10.3

function errorBody(code: string, message: string): ErrorResponse {
  return { error: { code, message } };
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({
    logger: deps.logger ?? false,
    bodyLimit: BODY_LIMIT_BYTES,
  });

  app.setNotFoundHandler((_request, reply) => {
    void reply.code(404).send(errorBody('not_found', 'Not found'));
  });

  app.setErrorHandler((error, request, reply) => {
    const status =
      typeof error === 'object' && error !== null && 'statusCode' in error
        ? Number(error.statusCode)
        : 500;
    if (status >= 400 && status < 500) {
      void reply.code(status).send(errorBody('bad_request', 'The request was not valid'));
      return;
    }
    request.log.error({ err: error }, 'unhandled error');
    void reply.code(500).send(errorBody('internal', 'Something went wrong'));
  });

  app.get('/v1/health', () => HealthResponse.parse({ status: 'ok' }));

  app.get('/v1/status', async (request, reply) => {
    let databaseOk = false;
    try {
      databaseOk = await deps.checkDatabase();
    } catch (err) {
      request.log.warn({ err }, 'database check failed');
    }
    let staticFeedVersion: string | null = null;
    if (databaseOk) {
      try {
        staticFeedVersion = await deps.staticFeedVersion();
      } catch (err) {
        request.log.warn({ err }, 'static feed version lookup failed');
      }
    }
    const body = StatusResponse.parse({
      database: databaseOk ? 'ok' : 'unreachable',
      static_feed_version: staticFeedVersion,
      realtime_feed_age_seconds: deps.realtimeFeedAgeSeconds(),
    });
    return reply.code(databaseOk ? 200 : 503).send(body);
  });

  return app;
}
