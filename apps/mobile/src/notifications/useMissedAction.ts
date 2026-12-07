import { router } from 'expo-router';
import { useEffect } from 'react';
import { api, queryClient } from '../api/instance';
import { todayKeys } from '../api/today';
import { missedRoute, tripRoute } from '../today/routes';
import { createMissedActionHandler } from './missed-action';
import { listenForResponses } from './native';

// Module scope, so the record of handled responses outlives a remount of the root layout.
const handle = createMissedActionHandler({
  report: (planId) => api.reportMissed(planId),
  reported: (planId) => {
    void queryClient.invalidateQueries({ queryKey: todayKeys.today });
    router.push(missedRoute(planId));
  },
  failed: (planId, error) => {
    // The error's name only (CLAUDE.md §8). The trip screen offers "I missed it" again.
    if (__DEV__)
      console.warn(
        'Notification "I missed it" failed',
        error instanceof Error ? error.name : typeof error,
      );
    router.push(tripRoute(planId));
  },
});

/**
 * "I missed it" tapped on a leave-now notification (§5.3): report it, then show the re-plan.
 * `ready`: the navigator is mounted, so a cold start can navigate.
 */
export function useMissedAction(ready: boolean): void {
  useEffect(() => {
    if (!ready) return;
    const subscription = listenForResponses(handle);
    return () => {
      subscription.remove();
    };
  }, [ready]);
}
