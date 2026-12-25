import {
  NEXT_TRIP_MAX_STOPS,
  NEXT_TRIP_MAX_WALK_MIN,
  NextTripRequest,
  NextTripResponse,
} from '@busward/shared';
import type { NearStop } from '../stops/near';
import type { ApiClient, CallOptions } from './client';
import { expectJson, parseBody, segment } from './http';

// POST /v1/schedule-items/:id/next-trip (founder decision 2026-12-08, "next class from here").
// The body is stop ids with walk minutes worked out on the phone, or "home": never coordinates
// (the schema has no field for them, and the server refuses unknown fields). Called directly,
// not through TanStack Query, so the stops near the student are not kept in the query cache.

type Api = Pick<ApiClient, 'request'>;

/**
 * The request for the stops near the student: the nearest first, at most NEXT_TRIP_MAX_STOPS,
 * leaving out any too far to walk. Null when none is left (plan from home instead).
 */
export function nearbyRequest(
  near: readonly NearStop[],
): Extract<NextTripRequest, { from: 'nearby' }> | null {
  const stops = near
    .filter((n) => n.walkMin <= NEXT_TRIP_MAX_WALK_MIN)
    .slice(0, NEXT_TRIP_MAX_STOPS)
    .map((n) => ({ stop_id: n.stop.stop_id, walk_minutes: n.walkMin }));
  return stops.length === 0 ? null : { from: 'nearby', stops };
}

export async function getNextTrip(
  api: Api,
  itemId: string,
  body: NextTripRequest,
  o?: CallOptions,
): Promise<NextTripResponse> {
  const parsed = parseBody(NextTripRequest, body);
  const path = `/v1/schedule-items/${segment(itemId)}/next-trip`;
  return expectJson(
    await api.request({ method: 'POST', path, body: parsed, ...o }),
    NextTripResponse,
  );
}
