import type { TripVehicleRequest } from '@busward/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/instance';
import { POLL_MS } from '../api/today';
import { getTripVehicle } from '../api/vehicle';

/**
 * The route and live bus of the trip the Map tab shows (null: none, nothing is asked). Asked
 * once for the route; refreshed every 30 s (LTC's feed refresh, §4.1) only while `live` (from 20
 * min before leaving until arrival) and `active` (the Map tab is focused, the app in front).
 */
export function useTripVehicle(leg: TripVehicleRequest | null, live: boolean, active: boolean) {
  return useQuery({
    queryKey: ['trip-vehicle', leg],
    queryFn: ({ signal }) => {
      // `enabled` keeps this from running without a leg.
      if (leg === null) throw new Error('no trip');
      return getTripVehicle(api, leg, { signal });
    },
    enabled: leg !== null && active,
    refetchInterval: active && live ? POLL_MS : false,
    refetchIntervalInBackground: false,
    // An old position is worse than none: do not keep one in the cache once off screen.
    gcTime: 0,
  });
}
