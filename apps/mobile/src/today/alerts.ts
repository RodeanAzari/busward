import type { AlertsResponse, TodayOption } from '@bustle/shared';
import type { CommuteView } from './view-model';

// Service alerts on Today only for the routes the student rides today (CLAUDE.md §2.4 item 7).

/** The API's limit on `routes=` (AlertsQuery in packages/shared). */
export const MAX_ALERT_ROUTES = 20;

/**
 * Route ids of every bus the student may still take today: each leg of the bus to take, the
 * backup, and the later buses home. Skipped and finished commutes do not count. Sorted, so the
 * query key is stable between refreshes.
 */
export function routesToWatch(views: readonly CommuteView[]): string[] {
  const routes = new Set<string>();
  const add = (o: TodayOption | null | undefined) => {
    for (const leg of o?.legs ?? []) routes.add(leg.route_id);
  };
  for (const v of views) {
    if (v.status === 'skipped' || v.status === 'finished') continue;
    add(v.bus?.option);
    add(v.backup?.bus.option);
    for (const o of v.laterBuses) add(o);
    if (v.status === 'upcoming') add(v.lastBus);
  }
  return [...routes].sort().slice(0, MAX_ALERT_ROUTES);
}

export type ServiceAlert = AlertsResponse['alerts'][number];

/**
 * The alerts to show: those naming one of the student's routes. The server already filters by
 * the routes asked for; this keeps a cached answer for an earlier route list from showing an
 * alert for a route the student no longer rides.
 */
export function alertsForRoutes(
  alerts: AlertsResponse | undefined,
  routes: readonly string[],
): ServiceAlert[] {
  if (alerts === undefined) return [];
  const mine = new Set(routes);
  return alerts.alerts.filter((a) => a.route_ids.some((r) => mine.has(r)));
}
