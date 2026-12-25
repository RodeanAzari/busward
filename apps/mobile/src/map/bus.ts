import type { TripVehicleResponse } from '@busward/shared';
import { strings } from '../strings';
import { fill } from '../strings/format';
import type { LngLat } from './area';

// The student's bus on the Map tab (P2-8, second slice): what to draw and say from the
// server's answer to GET /v1/plans/:id/vehicle. A position is shown only while it is at most
// 120 s old, counting the time since the answer arrived (§4.1, §5.5); otherwise the map says
// "No live position" in words and draws no bus. A bus still finishing its previous trip (the one
// LTC named for ours, DECISIONS 2026-12-08) is shown and says so.

const s = strings.map;

/** §4.1: older than this, a position is not shown. */
export const MAX_POSITION_AGE_SECS = 120;

export type BusView =
  | {
      readonly kind: 'live';
      readonly route: string;
      readonly at: LngLat;
      readonly ageSecs: number;
      /** The named bus is still on the trip before ours. */
      readonly previousTrip: boolean;
    }
  | { readonly kind: 'none'; readonly route: string; readonly canceled: boolean };

/**
 * What to show for the bus, or null when there is no bus to talk about (no answer yet, or a
 * commute with no single bus). `receivedAt` is when the answer arrived (phone clock), so the age
 * keeps counting between refreshes without comparing the phone's clock with the server's.
 */
export function busView(
  answer: TripVehicleResponse | undefined,
  receivedAt: number,
  now: number,
): BusView | null {
  const trip = answer?.trip ?? null;
  if (answer === undefined || trip === null) return null;
  const route = trip.route_short_name ?? trip.route_id;
  const v = answer.vehicle;
  if (v === null) return { kind: 'none', route, canceled: answer.reason === 'canceled' };
  const ageSecs = v.age_seconds + Math.max(0, Math.floor((now - receivedAt) / 1000));
  if (ageSecs > MAX_POSITION_AGE_SECS) return { kind: 'none', route, canceled: false };
  return {
    kind: 'live',
    route,
    at: [v.lon, v.lat],
    ageSecs,
    previousTrip: v.status === 'finishing_previous_trip',
  };
}

/** The card's two lines; also read by screen readers. Never colour alone (§8). */
export function busText(view: BusView): { title: string; detail: string } {
  const title = fill(s.busTitle, { route: view.route });
  if (view.kind === 'live') {
    const seconds = String(view.ageSecs);
    return {
      title,
      detail: fill(view.previousTrip ? s.busPreviousTrip : s.busUpdated, { seconds }),
    };
  }
  return { title, detail: view.canceled ? s.busCanceled : s.busNoPosition };
}

/**
 * The route line from boarding to alighting: the street path (`shape`) when the server has
 * one, else straight lines between the stops the bus calls at.
 */
export function pathGeoJson(
  answer: TripVehicleResponse | undefined,
): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  const trip = answer?.trip;
  const path = trip?.shape ?? trip?.path ?? [];
  return {
    type: 'FeatureCollection',
    features:
      path.length < 2
        ? []
        : [
            {
              type: 'Feature',
              properties: {},
              geometry: { type: 'LineString', coordinates: path.map((p) => [p.lon, p.lat]) },
            },
          ],
  };
}

/** The bus marker, only for a live position. */
export function busGeoJson(view: BusView | null): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: 'FeatureCollection',
    features:
      view?.kind !== 'live'
        ? []
        : [
            {
              type: 'Feature',
              properties: {
                route: view.route,
                label: view.previousTrip ? s.busMarkerPrevious : s.busMarker,
              },
              geometry: { type: 'Point', coordinates: [view.at[0], view.at[1]] },
            },
          ],
  };
}
