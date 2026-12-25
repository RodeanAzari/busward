import type { TodayResponse } from '@busward/shared';
import { useEffect, useMemo, useState } from 'react';
import { useScheduleItems } from '../api/hooks';
import { watchFixes } from '../location/native';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { useNextClass } from '../today/useNextClass';
import { splitToday } from '../today/view-model';
import type { LngLat } from './area';
import { busText, busView, pathGeoJson } from './bus';
import { busDistanceLine, busTime, fitBounds, mapTrip } from './next-trip';
import { useTripVehicle } from './useTripVehicle';

// The Map tab's trip (founder decision 2026-12-09; rules in next-trip.ts): which trip, its route
// and live bus, the student's position, what the card says and what the camera fits.

const s = strings.map;

/**
 * Where the student is, for the zoom and "Bus is … from you": kept in this hook's state only,
 * never sent or stored, and only while the tab is on screen with location already allowed.
 */
function useMyPosition(active: boolean, allowed: boolean): LngLat | null {
  const [me, setMe] = useState<LngLat | null>(null);
  useEffect(() => {
    if (!active || !allowed) {
      setMe(null);
      return;
    }
    let stop: (() => void) | null = null;
    let live = true;
    watchFixes(
      (fix) => {
        if (live) setMe([fix.lon, fix.lat]);
      },
      () => {
        if (live) setMe(null);
      },
    ).then(
      (end) => {
        if (live) stop = end;
        else end();
      },
      () => {
        if (live) setMe(null);
      },
    );
    return () => {
      live = false;
      stop?.();
    };
  }, [active, allowed]);
  return me;
}

export function useMapTrip(
  today: TodayResponse | undefined,
  now: number,
  active: boolean,
  locationAllowed: boolean,
) {
  const items = useScheduleItems().data?.items;
  const nextClass = useNextClass(today, now, active);
  const trip = mapTrip({
    commute: today === undefined ? null : splitToday(today, items, now).next,
    nextClassBus: nextClass.state.kind === 'trip' ? nextClass.state.view.bus : null,
    away: nextClass.away,
    now,
  });
  const showBus = trip !== null && busTime(trip, now);
  const vehicle = useTripVehicle(trip?.leg ?? null, showBus, active);
  const me = useMyPosition(active, locationAllowed);

  const answer = trip === null ? undefined : vehicle.data;
  const bus = showBus ? busView(answer, vehicle.dataUpdatedAt, now) : null;
  const routeName = answer?.trip?.route_short_name ?? answer?.trip?.route_id ?? null;
  // No answer at all (e.g. offline) while the bus is due: still say there is no live position.
  const busLines =
    trip === null
      ? null
      : !showBus
        ? {
            title: routeName === null ? s.busMarker : fill(s.busTitle, { route: routeName }),
            detail: s.busNotYet,
          }
        : bus !== null
          ? busText(bus)
          : vehicle.isError
            ? { title: s.busMarker, detail: s.busNoPosition }
            : null;
  const distance = busDistanceLine({ bus, me, stopsAway: answer?.progress?.stops_away ?? null });
  const route = useMemo(() => pathGeoJson(answer), [answer]);
  const routePoints: LngLat[] = (answer?.trip?.shape ?? answer?.trip?.path ?? []).map((p) => [
    p.lon,
    p.lat,
  ]);
  const boarding = answer?.trip?.path[0];
  const live = bus?.kind === 'live' ? bus.at : null;
  const fit =
    trip === null
      ? null
      : fitBounds({
          me,
          bus: live,
          boarding: boarding === undefined ? null : [boarding.lon, boarding.lat],
          route: routePoints,
        });
  // Refit only when what is fitted changes kind (a bus appears, the student's position arrives,
  // another trip or its route arrives), not on every 30 s update, so the map does not jump.
  const fitKey =
    trip === null || fit === null
      ? null
      : [
          trip.leg.trip_id,
          live === null ? 'route' : 'bus',
          me === null ? 'away' : 'me',
          String(routePoints.length),
        ].join(':');

  return {
    /** "Where's my bus" needs a planned trip to campus, while its bus is shown. */
    planId: trip !== null && showBus ? trip.planId : null,
    busLines,
    distance,
    bus,
    route,
    fit,
    fitKey,
  };
}
