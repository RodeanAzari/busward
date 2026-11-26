import type { DeparturesResponse, TodayOption } from '@bustle/shared';
import type { DepartureStatus } from '../components/pill';

// Live state of the planned bus at its boarding stop. GET /v1/today carries timetabled times
// only (`times: "scheduled"`), so the app looks the bus up in GET /v1/departures for that stop,
// matching on trip_id + service_date as the server does (CLAUDE.md §4.2). Anything short of a
// fresh live prediction for that exact trip is "scheduled": a scheduled time is never shown as
// live (§5.5).

export type TodayLeg = TodayOption['legs'][number];

export type LiveInfo =
  | { readonly kind: 'live'; readonly delaySecs: number }
  | { readonly kind: 'scheduled' }
  /** LTC cancelled the trip; the server's monitor re-plans on its next tick (§5.3). */
  | { readonly kind: 'cancelled' }
  /** The bus will not stop at this stop. */
  | { readonly kind: 'skipped' };

export const SCHEDULED: LiveInfo = { kind: 'scheduled' };

export function liveInfoFor(departures: DeparturesResponse | undefined, leg: TodayLeg): LiveInfo {
  if (departures === undefined || departures.stop_id !== leg.from_stop_id) return SCHEDULED;
  const d = departures.departures.find(
    (x) => x.trip_id === leg.trip_id && x.service_date === leg.service_date,
  );
  if (d === undefined) return SCHEDULED;
  // Cancellations and skips come from the live feed; the server only reports them when fresh.
  if (d.status === 'cancelled') return { kind: 'cancelled' };
  if (d.status === 'skipped') return { kind: 'skipped' };
  if (departures.realtime !== 'live' || d.time_source !== 'live') return SCHEDULED;
  const delaySecs = Math.round((Date.parse(d.expected_at) - Date.parse(d.scheduled_at)) / 1000);
  return Number.isFinite(delaySecs) ? { kind: 'live', delaySecs } : SCHEDULED;
}

/** Seconds to move the bus's planned times by: the live delay, else nothing. */
export function shiftOf(live: LiveInfo): number {
  return live.kind === 'live' ? live.delaySecs : 0;
}

/** For StatusPill. Null for cancelled and skipped, which get their own words. */
export function departureStatus(live: LiveInfo): DepartureStatus | null {
  switch (live.kind) {
    case 'live':
      return { source: 'live', delayMinutes: Math.round(live.delaySecs / 60) };
    case 'scheduled':
      return { source: 'scheduled' };
    default:
      return null;
  }
}
