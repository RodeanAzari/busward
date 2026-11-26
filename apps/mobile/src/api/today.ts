import { useMutation, useQuery } from '@tanstack/react-query';
import { api, queryClient } from './instance';

// Server state for the daily screens (M7): Today, trip detail, "I missed it". Kept apart from
// hooks.ts (setup screens) so the two can change independently.

/** The server's monitor ticks every 30 s (CLAUDE.md §4.1), so refreshing faster shows nothing new. */
export const POLL_MS = 30_000;

export const todayKeys = {
  today: ['today'],
  departures: (stopId: string) => ['departures', stopId],
  alerts: (routes: readonly string[]) => ['alerts', routes.join(',')],
} as const;

/**
 * `active`: the screen is focused and the app is in the foreground. Only then is it refreshed
 * every 30 s; nothing is polled in the background.
 */
export function useToday(active: boolean) {
  return useQuery({
    queryKey: todayKeys.today,
    queryFn: ({ signal }) => api.getToday({ signal }),
    refetchInterval: active ? POLL_MS : false,
    refetchIntervalInBackground: false,
  });
}

/** Departures at the planned bus's stop, to tell whether its time is live (src/today/live.ts). */
export function useDepartures(stopId: string | undefined, active: boolean) {
  return useQuery({
    queryKey: todayKeys.departures(stopId ?? ''),
    queryFn: ({ signal }) => {
      if (stopId === undefined) throw new Error('disabled query ran');
      return api.getDepartures(stopId, { signal });
    },
    enabled: stopId !== undefined,
    refetchInterval: active ? POLL_MS : false,
    refetchIntervalInBackground: false,
  });
}

/** LTC alerts on the student's routes today. Not asked for when there are none. */
export function useAlerts(routes: readonly string[], active: boolean) {
  return useQuery({
    queryKey: todayKeys.alerts(routes),
    queryFn: ({ signal }) => api.getAlerts(routes, { signal }),
    enabled: routes.length > 0,
    refetchInterval: active ? POLL_MS : false,
    refetchIntervalInBackground: false,
  });
}

const refetchToday = () => queryClient.invalidateQueries({ queryKey: todayKeys.today });

/** "I missed it": the server re-plans; the new plan arrives with the next GET /v1/today. */
export function useReportMissed() {
  return useMutation({
    mutationFn: (planId: string) => api.reportMissed(planId),
    onSuccess: refetchToday,
  });
}

export function useSkipPlan() {
  return useMutation({
    mutationFn: (planId: string) => api.skipPlan(planId),
    onSuccess: refetchToday,
  });
}
