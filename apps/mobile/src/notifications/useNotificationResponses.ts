import { router } from 'expo-router';
import { useEffect } from 'react';
import { api, queryClient } from '../api/instance';
import { todayKeys } from '../api/today';
import { createNewTermTapHandler } from '../new-term/reminder';
import { routes } from '../onboarding/steps';
import { missedRoute, tripRoute } from '../today/routes';
import { createMissedActionHandler, type ResponseLike } from './missed-action';
import { listenForResponses } from './native';

// Module scope, so the record of handled responses outlives a remount of the root layout.
const missed = createMissedActionHandler({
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

const newTerm = createNewTermTapHandler(() => {
  router.push(routes.importTimetable);
});

/** Each handler acts only on its own responses and ignores the rest. */
function handle(response: ResponseLike): void {
  missed(response);
  newTerm(response);
}

/**
 * What a tapped notification does: "I missed it" on a leave-now (§5.3) reports it, then shows
 * the re-plan; the new-term reminder opens the timetable import. `ready`: the navigator is
 * mounted, so a cold start can navigate.
 */
export function useNotificationResponses(ready: boolean): void {
  useEffect(() => {
    if (!ready) return;
    const subscription = listenForResponses(handle);
    return () => {
      subscription.remove();
    };
  }, [ready]);
}
