import { AlertsResponse, DeparturesResponse } from '@busward/shared';
import type { ApiClient, CallOptions } from './client';
import { ApiClientError } from './errors';
import { expectJson } from './http';

// Next departures at a stop and LTC service alerts for routes (CLAUDE.md §7.2).

type Api = Pick<ApiClient, 'request'>;

/** GET /v1/departures?stop_id=. */
export async function getDepartures(
  api: Api,
  stopId: string,
  o?: CallOptions,
): Promise<DeparturesResponse> {
  const path = `/v1/departures?stop_id=${encodeURIComponent(stopId)}`;
  return expectJson(await api.request({ method: 'GET', path, ...o }), DeparturesResponse);
}

/** The server takes at most 20 route IDs of letters, digits, "_" and "-" (AlertsQuery). */
const ROUTE_ID = /^[A-Za-z0-9_-]{1,20}$/;
export const MAX_ALERT_ROUTES = 20;

/**
 * GET /v1/alerts?routes=. A route ID the server would reject is a programming error, so it fails
 * here without sending, like `parseBody`. "Not available yet" (503) is thrown as an `http`
 * error with code `alerts_unavailable`: unknown is not the same as "no alerts".
 */
export async function getAlerts(
  api: Api,
  routeIds: readonly string[],
  o?: CallOptions,
): Promise<AlertsResponse> {
  if (
    routeIds.length === 0 ||
    routeIds.length > MAX_ALERT_ROUTES ||
    !routeIds.every((r) => ROUTE_ID.test(r))
  ) {
    throw new ApiClientError('invalid_request', 'invalid_request', 'Invalid fields: routes');
  }
  const path = `/v1/alerts?routes=${routeIds.join(',')}`;
  return expectJson(await api.request({ method: 'GET', path, ...o }), AlertsResponse);
}
