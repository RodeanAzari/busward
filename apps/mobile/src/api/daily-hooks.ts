import type { SkipRequest } from '@busward/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, queryClient } from './instance';
import { queryKeys } from './query-client';
import { addSkip, getSkips, removeSkip } from './schedule';
import { exportMyData, pause } from './settings-api';
import { getAlerts, getDepartures } from './stops';

// Server state for the Schedule, Stops and Settings tabs (M7). Kept apart from hooks.ts so
// the Today screen, built in parallel, can add its own without both editing one file.

export const dailyKeys = {
  skips: ['skips'],
  departures: (stopId: string) => ['departures', stopId],
  alerts: (routeIds: readonly string[]) => ['alerts', [...routeIds].sort().join(',')],
} as const;

/** The server polls LTC every 30 s (CLAUDE.md §4.1); asking more often shows nothing new. */
const LIVE_REFRESH_MS = 30_000;

/**
 * A skip or pause re-plans today on the server. Today's commutes are refetched (whatever key
 * the Today screen uses, it is not in this file's cache entries) by refetching everything
 * except the stop list, which is large and does not change.
 */
function refetchAfterPlanChange() {
  void queryClient.invalidateQueries({
    predicate: (q) => q.queryKey[0] !== queryKeys.stops[0],
  });
}

export function useSkips() {
  return useQuery({
    queryKey: dailyKeys.skips,
    queryFn: ({ signal }) => getSkips(api, { signal }),
  });
}

export function useAddSkip() {
  return useMutation({
    mutationFn: (skip: SkipRequest) => addSkip(api, skip),
    onSuccess: refetchAfterPlanChange,
  });
}

export function useRemoveSkip() {
  return useMutation({
    mutationFn: (skip: SkipRequest) => removeSkip(api, skip),
    onSuccess: refetchAfterPlanChange,
  });
}

/** Pause until a date, or resume with null. The answer is the new settings. */
export function usePause() {
  return useMutation({
    mutationFn: (until: string | null) => pause(api, until),
    onSuccess: (saved) => {
      queryClient.setQueryData(queryKeys.settings, saved);
      refetchAfterPlanChange();
    },
  });
}

export function useDepartures(stopId: string | null) {
  return useQuery({
    queryKey: dailyKeys.departures(stopId ?? ''),
    queryFn: ({ signal }) => {
      // `enabled` keeps this from running without a stop.
      if (stopId === null) throw new Error('no stop');
      return getDepartures(api, stopId, { signal });
    },
    enabled: stopId !== null,
    refetchInterval: LIVE_REFRESH_MS,
  });
}

export function useAlerts(routeIds: readonly string[]) {
  return useQuery({
    queryKey: dailyKeys.alerts(routeIds),
    queryFn: ({ signal }) => getAlerts(api, routeIds, { signal }),
    enabled: routeIds.length > 0,
    refetchInterval: LIVE_REFRESH_MS,
  });
}

export function useExportMyData() {
  return useMutation({ mutationFn: () => exportMyData(api) });
}
