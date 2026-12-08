import { useQuery } from '@tanstack/react-query';
import { api } from '../api/instance';
import { POLL_MS } from '../api/today';
import { getPlanVehicle } from '../api/vehicle';

/**
 * The bus of `planId` (null: no commute in its trip window, nothing is asked). Refreshed every
 * 30 s (LTC's feed refresh, §4.1) only while `active`: the Map tab is focused and the app is in
 * the foreground; nothing is polled otherwise.
 */
export function usePlanVehicle(planId: string | null, active: boolean) {
  return useQuery({
    queryKey: ['plan-vehicle', planId],
    queryFn: ({ signal }) => getPlanVehicle(api, planId ?? '', { signal }),
    enabled: planId !== null && active,
    refetchInterval: active ? POLL_MS : false,
    refetchIntervalInBackground: false,
    // An old position is worse than none: do not keep one in the cache once off screen.
    gcTime: 0,
  });
}
