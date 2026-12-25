import type { TripVehicleRequest } from '@busward/shared';
import { distanceM } from '@busward/gtfs/geo';
import { WINDOW_BEFORE_LEAVE_MS } from '../location/trip-window';
import { strings } from '../strings';
import { fill } from '../strings/format';
import type { ShownBus } from '../today/live';
import { boundsOf, inBounds, type Bounds, type LngLat } from './area';
import type { BusView } from './bus';

// The trip the Map tab shows (founder decision 2026-12-09): one at a time, the one the student
// takes next, as Today's top card says: the bus to a later class when Today offers one, else the
// next commute's bus (to campus, or the next bus home). Its route is drawn whenever there is one;
// the live bus only from 20 min before leaving (the trip window's start) until arrival. The map
// fits the student, the bus and the boarding stop, and one line says how far the bus is. The
// phone's position is used only here, on the phone.

const s = strings.map;

export interface MapTrip {
  /** The bus's first leg, as POST /v1/trips/vehicle takes it. */
  readonly leg: TripVehicleRequest;
  /** The commute's plan when it is a trip to campus ("Where's my bus" needs one); else null. */
  readonly planId: string | null;
  /** From when the live bus is shown and polled (epoch ms). */
  readonly busFrom: number;
  /** Arrival at the door: after it, the trip is over (epoch ms). */
  readonly until: number;
}

/** The trip to show, or null when there is none or it is over. */
export function mapTrip(args: {
  /** Today's top commute (after hiding the trip home when the student is away). */
  commute: {
    readonly id: string;
    readonly kind: 'outbound' | 'return';
    readonly bus: ShownBus | null;
  } | null;
  /** The "next class" card's bus, when it shows one. */
  nextClassBus: ShownBus | null;
  /** Away from campus before a later class: Today hides the trip home, and so does the map. */
  away: boolean;
  now: number;
}): MapTrip | null {
  const { nextClassBus } = args;
  const commute = args.away && args.commute?.kind === 'return' ? null : args.commute;
  const bus = nextClassBus ?? commute?.bus ?? null;
  const leg = bus?.option.legs[0];
  if (bus === null || leg === undefined) return null;
  const until = Date.parse(bus.doorArrivalAt);
  if (!(args.now < until)) return null;
  return {
    leg: {
      trip_id: leg.trip_id,
      service_date: leg.service_date,
      from_stop_id: leg.from_stop_id,
      to_stop_id: leg.to_stop_id,
    },
    planId: nextClassBus === null && commute?.kind === 'outbound' ? commute.id : null,
    busFrom: Date.parse(bus.leaveAt) - WINDOW_BEFORE_LEAVE_MS,
    until,
  };
}

/** Whether the live bus is shown (and polled) now. */
export function busTime(trip: MapTrip, now: number): boolean {
  return now >= trip.busFrom && now < trip.until;
}

/** The smallest box the camera opens to, so one point (or two close ones) is not over-zoomed. */
const MIN_SPAN = 0.004;

/**
 * What the camera fits: with a live bus, the student, the bus and the boarding stop; without
 * one, the route and the student. Points outside the tiles are left out. Null: nothing to fit.
 */
export function fitBounds(args: {
  me: LngLat | null;
  bus: LngLat | null;
  boarding: LngLat | null;
  route: readonly LngLat[];
}): Bounds | null {
  const { me, bus, boarding } = args;
  const points = (bus !== null ? [me, bus, boarding] : [...args.route, me]).filter(
    (p): p is LngLat => p !== null && inBounds(p),
  );
  const box = boundsOf(points);
  if (box === null) return null;
  const [w, south, e, n] = box;
  const padLon = Math.max(0, MIN_SPAN - (e - w)) / 2;
  const padLat = Math.max(0, MIN_SPAN - (n - south)) / 2;
  return [w - padLon, south - padLat, e + padLon, n + padLat];
}

/** "350 m" (to the nearest 50 m) under 1 km, "1.4 km" above. */
export function formatDistance(m: number): string {
  if (m < 950) return fill(s.metres, { m: String(Math.max(50, Math.round(m / 50) * 50)) });
  // Rounded in whole hundreds of metres first: 0.95.toFixed(1) is "0.9" in floating point.
  return fill(s.kilometres, { km: (Math.round(m / 100) / 10).toFixed(1) });
}

/**
 * How far the bus is, in one line: straight-line distance from the student (when the phone
 * knows where they are) and stops before their stop (while the bus is on their trip and has not
 * reached it). Null without a live bus, or with nothing to say.
 */
export function busDistanceLine(args: {
  bus: BusView | null;
  me: LngLat | null;
  /** From the server's progress: stops the bus still calls at up to the boarding stop. */
  stopsAway: number | null;
}): string | null {
  const { bus, me, stopsAway } = args;
  if (bus === null || bus.kind !== 'live') return null;
  const parts: string[] = [];
  if (me !== null) {
    const m = distanceM({ lat: me[1], lon: me[0] }, { lat: bus.at[1], lon: bus.at[0] });
    parts.push(fill(s.busDistance, { distance: formatDistance(m) }));
  }
  if (!bus.previousTrip && stopsAway !== null) {
    parts.push(
      stopsAway === 1 ? s.busStopNext : fill(s.busStopsAway, { count: String(stopsAway) }),
    );
  }
  return parts.length === 0 ? null : parts.join(' · ');
}
