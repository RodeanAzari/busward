import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
} from 'fastify';
import {
  FeedHealthResponse,
  HealthResponse,
  StatusResponse,
  type ErrorResponse,
} from '@busward/shared';
import { alertRoutes, type AlertsDeps } from './api/alerts.ts';
import { authenticate, deviceIdOf } from './api/auth.ts';
import { clientIp } from './api/client-ip.ts';
import { campusRoutes } from './api/campus.ts';
import type { ApiDeps } from './api/deps.ts';
import { departureRoutes, type DeparturesDeps } from './api/departures.ts';
import { createDeviceRoute, deviceRoutes } from './api/devices.ts';
import { ApiError } from './api/errors.ts';
import { exportRoutes } from './api/export.ts';
import { feedbackRoutes } from './api/feedback.ts';
import { mapRoutes } from './api/map.ts';
import { missedRoutes, type MissedDeps } from './api/missed.ts';
import { nextTripRoutes, type NextTripDeps } from './api/next-trip.ts';
import { placeRoutes } from './api/places.ts';
import { positionRoutes } from './api/position.ts';
import { createRateLimiter, type LimitName } from './api/rate-limit.ts';
import { scheduleItemRoutes } from './api/schedule-items.ts';
import { settingsRoutes } from './api/settings.ts';
import { skipRoutes } from './api/skips.ts';
import { stopRoutes } from './api/stops.ts';
import { todayRoutes, type TodayDeps } from './api/today.ts';
import { tripVehicleRoutes, vehicleRoutes, type VehicleDeps } from './api/vehicle.ts';

export interface AppDeps extends ApiDeps, MissedDeps {
  /** Resolves true when the database answers; may throw. */
  checkDatabase: () => Promise<boolean>;
  /** feed_version of the static feed in force today, or null if none is loaded; may throw. */
  staticFeedVersion: () => Promise<string | null>;
  /** Seconds since the latest real-time feed's header time; null if none received or not polling. */
  realtimeFeedAgeSeconds: () => number | null;
  /** Feed health for the uptime monitor (feeds/feed-health.ts); logs changes of state. */
  feedHealth: () => Promise<FeedHealthResponse>;
  /** Latest LTC alerts feed from the poller; null if none received or not polling. */
  currentAlerts: AlertsDeps['currentAlerts'];
  /** Latest Trip Updates feed from the poller; null if none received or not polling. */
  currentTripUpdates: DeparturesDeps['currentTripUpdates'];
  /** Latest Vehicle Positions feed from the poller; null if none received or not polling. */
  currentVehiclePositions: VehicleDeps['currentVehiclePositions'];
  /** Per-date timetables of the static version in force (shared with the planner). */
  timetables: DeparturesDeps['timetables'];
  /** The usable London forecast for the weather buffer (feeds/weather.ts); omitted: none. */
  currentWeather?: TodayDeps['currentWeather'];
  /** Each building's candidate stops, for POST /v1/schedule-items/:id/next-trip; unset: 503. */
  campusStops?: NextTripDeps['campusStops'];
  /** Called after a successful change to a device's schedule, places or settings (re-plan). */
  onUserDataChanged?: (deviceId: string) => void;
  /** Folder holding the map files from `pnpm map:tiles`; unset, the map routes answer 404. */
  mapDataDir?: string;
  /** Key per-IP limits on Fly's `Fly-Client-IP` header; only behind Fly's proxy (config). */
  trustFlyClientIp?: boolean;
  logger?: FastifyServerOptions['logger'];
}

/** Routes whose writes change what the planner sees (next-trip only reads). */
const PLAN_INPUT_ROUTE =
  /^\/v1\/(?!schedule-items\/:id\/next-trip$)((settings|pause|places|schedule-items|skips)(\/|$)|plans\/:id\/skip$)/;

/** Routes under this prefix count against the `map` per-IP limit instead of `ip`. */
const MAP_ROUTE_PREFIX = '/v1/map/';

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

  const limiter = createRateLimiter(deps.clock);
  const trustFlyClientIp = deps.trustFlyClientIp ?? false;
  /** onRequest hook enforcing one rate limit, keyed by the client IP or the device. */
  const rateLimit =
    (name: LimitName, by: 'ip' | 'device') =>
    async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const key = by === 'ip' ? clientIp(request, trustFlyClientIp) : deviceIdOf(request);
      const retryAfter = limiter.hit(name, key);
      if (retryAfter === null) return;
      request.log.warn({ limit: name }, 'rate limited');
      void reply.header('retry-after', String(retryAfter));
      throw new ApiError(429, 'rate_limited', 'Too many requests; try again later');
    };
  // On the root, so it also counts requests to unknown routes. Map files have their own,
  // larger per-IP budget (a map session is 50–150 requests and campus Wi-Fi shares one address;
  // DECISIONS 2026-12-08) and do not use up the general one. Chosen by the matched route, not
  // the raw URL, so no other route can be reached under the map budget.
  const ipLimit = rateLimit('ip', 'ip');
  const mapLimit = rateLimit('map', 'ip');
  app.addHook('onRequest', async (request, reply) => {
    const route = request.routeOptions.url ?? '';
    await (route.startsWith(MAP_ROUTE_PREFIX) ? mapLimit : ipLimit)(request, reply);
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ApiError) {
      void reply.code(error.statusCode).send(errorBody(error.code, error.message));
      return;
    }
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

  // Every route is registered inside this plugin, so a root onRoute hook added before
  // ready() sees all of them (the authorisation matrix test relies on this).
  void app.register(async (api) => {
    publicRoutes(api, deps);
    mapRoutes(api, deps.mapDataDir);

    await api.register((open, _opts, done) => {
      open.addHook('onRequest', rateLimit('createDevice', 'ip'));
      createDeviceRoute(open, deps);
      done();
    });

    // Everything below needs a device secret; device_id comes only from it (§10.3).
    await api.register(async (authed) => {
      authed.addHook('onRequest', authenticate(deps.pool, deps.clock));
      authed.addHook('onRequest', rateLimit('device', 'device'));
      // §5.2: re-plan whenever a schedule, places or settings change.
      authed.addHook('onResponse', (request, reply, done) => {
        if (
          deps.onUserDataChanged !== undefined &&
          request.method !== 'GET' &&
          reply.statusCode < 400 &&
          PLAN_INPUT_ROUTE.test(request.routeOptions.url ?? '')
        ) {
          deps.onUserDataChanged(deviceIdOf(request));
        }
        done();
      });
      deviceRoutes(authed, deps);
      exportRoutes(authed, deps);
      settingsRoutes(authed, deps);
      placeRoutes(authed, deps);
      scheduleItemRoutes(authed, deps);
      skipRoutes(authed, deps);
      stopRoutes(authed, deps);
      campusRoutes(authed);
      alertRoutes(authed, deps);
      departureRoutes(authed, deps);
      todayRoutes(authed, deps);
      missedRoutes(authed, deps);
      vehicleRoutes(authed, deps);
      await authed.register((strict, _opts, done) => {
        strict.addHook('onRequest', rateLimit('feedback', 'device'));
        feedbackRoutes(strict, deps);
        done();
      });
      await authed.register((strict, _opts, done) => {
        strict.addHook('onRequest', rateLimit('position', 'device'));
        positionRoutes(strict, deps);
        done();
      });
      await authed.register((strict, _opts, done) => {
        strict.addHook('onRequest', rateLimit('nextTrip', 'device'));
        nextTripRoutes(strict, deps);
        done();
      });
      await authed.register((strict, _opts, done) => {
        strict.addHook('onRequest', rateLimit('tripVehicle', 'device'));
        tripVehicleRoutes(strict, deps);
        done();
      });
    });
  });

  return app;
}

function publicRoutes(app: FastifyInstance, deps: AppDeps): void {
  // Liveness for Fly's health check (fly.toml): never depends on LTC, so a stale feed cannot
  // make Fly restart the machine. Feed problems are reported by /v1/health/feeds instead.
  app.get('/v1/health', () => HealthResponse.parse({ status: 'ok' }));

  // For the external uptime monitor (§5.5 ops alert; DECISIONS 2026-12-08): 503 names the
  // failing check. Not used by Fly's health check.
  app.get('/v1/health/feeds', async (_request, reply) => {
    const body = FeedHealthResponse.parse(await deps.feedHealth());
    return reply.code(body.status === 'ok' ? 200 : 503).send(body);
  });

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
}
