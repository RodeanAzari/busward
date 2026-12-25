import type { Place, StopsResponse, TodayResponse } from '@busward/shared';
import type { LngLat } from './area';

// The stops the Map tab marks (P2-8 first slice): the student's home stops, and the campus stops
// where today's outbound buses drop them. All from data the app already has (GET /v1/places,
// /v1/stops, /v1/today); nothing new is sent or stored.

export type MapStop = {
  stopId: string;
  name: string;
  kind: 'home' | 'campus';
  at: LngLat;
};

type Stop = StopsResponse['stops'][number];

/**
 * Home stops first, in the student's order, then campus stops in commute order. A stop that is
 * both is marked once, as home. Stops missing from the stop list (an old feed) are left out.
 */
export function mapStops(
  places: readonly Place[],
  today: TodayResponse | undefined,
  stops: readonly Stop[],
): MapStop[] {
  const byId = new Map(stops.map((s) => [s.stop_id, s]));
  const out: MapStop[] = [];
  const seen = new Set<string>();
  const add = (stopId: string, kind: MapStop['kind']) => {
    if (seen.has(stopId)) return;
    const stop = byId.get(stopId);
    if (stop === undefined) return;
    seen.add(stopId);
    out.push({ stopId, name: stop.name, kind, at: [stop.lon, stop.lat] });
  };
  for (const p of places) add(p.stop_id, 'home');
  for (const commute of today?.commutes ?? []) {
    if (commute.kind !== 'outbound' || commute.primary === null) continue;
    const last = commute.primary.legs.at(-1);
    if (last !== undefined) add(last.to_stop_id, 'campus');
  }
  return out;
}

/** The markers as GeoJSON points for the map's symbol and circle layers. */
export function stopsGeoJson(list: readonly MapStop[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: 'FeatureCollection',
    features: list.map((s) => ({
      type: 'Feature',
      id: s.stopId,
      properties: { kind: s.kind, name: s.name },
      geometry: { type: 'Point', coordinates: [s.at[0], s.at[1]] },
    })),
  };
}
