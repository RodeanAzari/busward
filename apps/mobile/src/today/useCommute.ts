import { useScheduleItems } from '../api/hooks';
import { useToday } from '../api/today';
import { todayScreenState, type TodayScreen } from './screen-state';
import { useNow, useRefetchOnActive, useScreenActive } from './useActive';
import { viewCommute, type CommuteView } from './view-model';

/** One of today's commutes, with the monitor's live state of its bus, refreshed while open. */
export function useCommute(planId: string | undefined): {
  screen: TodayScreen;
  view: CommuteView | null;
  refetch: () => void;
} {
  const active = useScreenActive();
  const today = useToday(active);
  useRefetchOnActive(active, today.refetch);
  const now = useNow(active);
  const items = useScheduleItems().data?.items;
  const screen = todayScreenState({
    data: today.data,
    error: today.error,
    dataUpdatedAt: today.dataUpdatedAt,
    now,
  });
  const commute =
    screen.kind === 'ready' ? screen.today.commutes.find((c) => c.id === planId) : undefined;
  const view = commute === undefined ? null : viewCommute(commute, items, now);
  return {
    screen,
    view,
    refetch: () => {
      void today.refetch();
    },
  };
}
