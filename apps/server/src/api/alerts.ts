import type { FastifyInstance } from 'fastify';
import { alertsFor, isActive, type AlertsFeed } from '@busward/gtfs/rt-alerts';
import { AlertsQuery, AlertsResponse, type Clock } from '@busward/shared';
import { ApiError, parseRequest } from './errors.ts';

export interface AlertsDeps {
  clock: Clock;
  /** Latest alerts feed from the poller; null if none received (or not polling). */
  currentAlerts: () => AlertsFeed | null;
}

export function alertRoutes(app: FastifyInstance, deps: AlertsDeps): void {
  app.get('/v1/alerts', (request) => {
    const routes = parseRequest(AlertsQuery, request.query).routes;
    const feed = deps.currentAlerts();
    // Unknown is not the same as "no alerts": say so instead of returning an empty list.
    if (feed === null)
      throw new ApiError(503, 'alerts_unavailable', 'Service alerts are not available yet');
    const now = deps.clock();
    return AlertsResponse.parse({
      as_of: feed.timestamp.toString(),
      alerts: alertsFor(feed, routes, now).map((a) => {
        const period = a.periods.find((p) => isActive({ ...a, periods: [p] }, now));
        return {
          id: a.id,
          header: a.header,
          description: a.description,
          cause: a.cause,
          effect: a.effect,
          severity: a.severity,
          starts_at: period?.start?.toString() ?? null,
          ends_at: period?.end?.toString() ?? null,
          route_ids: a.routeIds,
          stop_ids: a.stopIds,
        };
      }),
    });
  });
}
