import type { AlertsResponse, TodayOption } from '@busward/shared';
import type { CommuteView } from './view-model';

// Service alerts on Today only for the routes the student rides today (CLAUDE.md §2.4 item 7).

/** The API's limit on `routes=` (AlertsQuery in packages/shared). */
export const MAX_ALERT_ROUTES = 20;

/** For each route the student may still take today, the stops where they get on or off it. */
export type TripStops = ReadonlyMap<string, ReadonlySet<string>>;

/**
 * Every bus the student may still take today: each leg of the bus to take, the backup, and the
 * later buses home. Skipped and finished commutes do not count.
 */
export function stopsToWatch(views: readonly CommuteView[]): TripStops {
  const stops = new Map<string, Set<string>>();
  const add = (o: TodayOption | null | undefined) => {
    for (const leg of o?.legs ?? []) {
      const set = stops.get(leg.route_id) ?? new Set<string>();
      set.add(leg.from_stop_id).add(leg.to_stop_id);
      stops.set(leg.route_id, set);
    }
  };
  for (const v of views) {
    if (v.status === 'skipped' || v.status === 'finished') continue;
    add(v.bus?.option);
    add(v.backup?.bus.option);
    for (const o of v.laterBuses) add(o);
    if (v.status === 'upcoming') add(v.lastBus);
  }
  return stops;
}

/** The route ids to ask the API about: sorted, so the query key is stable between refreshes. */
export function routesToWatch(trips: TripStops): string[] {
  return [...trips.keys()].sort().slice(0, MAX_ALERT_ROUTES);
}

export type ServiceAlert = AlertsResponse['alerts'][number];

/**
 * The alerts to show (founder 2026-12-04: LTC posts dozens of stop closures and detours, most
 * at stops the student never uses). An alert counts if it names one of the student's routes and
 * either names no stops (it is about the whole route) or names a stop where the student gets on
 * or off that route. The route check also keeps a cached answer for an earlier route list from
 * showing an alert for a route the student no longer rides.
 */
export function alertsForTrips(
  alerts: AlertsResponse | undefined,
  trips: TripStops,
): ServiceAlert[] {
  if (alerts === undefined) return [];
  return alerts.alerts.filter((a) =>
    a.route_ids.some((r) => {
      const stops = trips.get(r);
      if (stops === undefined) return false;
      return a.stop_ids.length === 0 || a.stop_ids.some((s) => stops.has(s));
    }),
  );
}

/** Which alert page is showing after a horizontal swipe, clamped to the pages there are. */
export function pageAt(offsetX: number, pageWidth: number, total: number): number {
  if (pageWidth <= 0 || total <= 0) return 0;
  return Math.min(total - 1, Math.max(0, Math.round(offsetX / pageWidth)));
}
