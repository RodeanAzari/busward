import { TRANSIT_TZ, type DeparturesResponse } from '@bustle/shared';
import { statusPillContent } from '../components/pill';
import type { PillTone } from '../components/pill';
import { strings } from '../strings';

// Departure rows on the Stops tab (10-stops). Every time says in words whether it is live or
// from the timetable (CLAUDE.md §5.5: never present a scheduled time as live).

export type Departure = DeparturesResponse['departures'][number];

/** The words and tone for a departure's status pill. */
export function departureLabel(d: Departure): { text: string; tone: PillTone } {
  const s = strings.stops;
  if (d.status === 'cancelled') return { text: s.cancelled, tone: 'warn' };
  if (d.status === 'skipped') return { text: s.notStopping, tone: 'warn' };
  if (d.time_source === 'scheduled') return statusPillContent({ source: 'scheduled' });
  const delayMinutes =
    d.delay_minutes ??
    Math.round((Date.parse(d.expected_at) - Date.parse(d.scheduled_at)) / 60_000);
  return statusPillContent({ source: 'live', delayMinutes });
}

/**
 * The time shown for a departure. Cancelled and skipped keep the timetabled time (the server
 * says so); otherwise the expected time, live or scheduled as the label says.
 */
export function departureInstant(d: Departure): string {
  return d.status === 'cancelled' || d.status === 'skipped' ? d.scheduled_at : d.expected_at;
}

const torontoClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: TRANSIT_TZ,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Seconds after local midnight in America/Toronto (CLAUDE.md §4.2) of an instant. */
export function torontoSecondsOfDay(instant: string): number {
  const ms = Date.parse(instant);
  if (Number.isNaN(ms)) throw new Error('not an instant');
  const parts = torontoClock.formatToParts(new Date(ms));
  const num = (type: 'hour' | 'minute') => Number(parts.find((p) => p.type === type)?.value);
  return num('hour') * 3600 + num('minute') * 60;
}

/** The route as riders know it ("2", "102"); the feed's route ID when there is no short name. */
export function routeName(d: Pick<Departure, 'route_short_name' | 'route_id'>): string {
  return d.route_short_name ?? d.route_id;
}

/** The server's limit on routes per alerts request (AlertsQuery). */
const MAX_ROUTES = 20;
const ROUTE_ID = /^[A-Za-z0-9_-]{1,20}$/;

/**
 * The routes to ask service alerts for: those serving the stop, once each, in the order they
 * leave. IDs the alerts endpoint cannot take are left out rather than failing the request.
 */
export function routesOf(departures: readonly Departure[]): string[] {
  const routes: string[] = [];
  for (const d of departures) {
    if (routes.length >= MAX_ROUTES) break;
    if (ROUTE_ID.test(d.route_id) && !routes.includes(d.route_id)) routes.push(d.route_id);
  }
  return routes;
}

/** A line saying why times are timetabled, or null when the live feed was used. */
export function realtimeNote(realtime: DeparturesResponse['realtime']): string | null {
  const s = strings.stops;
  if (realtime === 'stale') return s.realtimeStale;
  if (realtime === 'unavailable') return s.realtimeUnavailable;
  return null;
}
