import { useScheduleItems } from '../api/hooks';
import { useDepartures, useToday } from '../api/today';
import { liveInfoFor, SCHEDULED, type LiveInfo } from './live';
import { todayScreenState, type TodayScreen } from './screen-state';
import { useNow, useRefetchOnActive, useScreenActive } from './useActive';
import { viewCommute, type CommuteView } from './view-model';

/** One of today's commutes with the live state of its bus, refreshed while the screen is open. */
export function useCommute(planId: string | undefined): {
  screen: TodayScreen;
  view: CommuteView | null;
  live: LiveInfo;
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
  const first = view?.option?.legs[0];
  const departures = useDepartures(first?.from_stop_id, active);
  return {
    screen,
    view,
    live: first === undefined ? SCHEDULED : liveInfoFor(departures.data, first),
    refetch: () => {
      void today.refetch();
    },
  };
}
