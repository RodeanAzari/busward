import type { Places, ScheduleItemInput, SettingsUpdate } from '@busward/shared';
import { queryOptions, useMutation, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { z } from 'zod';
import { api, deleteMyData, queryClient } from './instance';
import { queryKeys } from './query-client';
import { saveRows } from '../timetable/save';
import type { PreviewRow } from '../timetable/to-items';
import { buildStopIndex, type StopIndex } from './stop-search';

// Server state for setup screens (CLAUDE.md §3). Writes put the server's answer in the cache.

/** All stops, for on-device search. Kept for the session; the list changes only with the feed. */
export function useStops() {
  return useQuery({
    queryKey: queryKeys.stops,
    queryFn: ({ signal }) => api.getStops({ signal }),
    staleTime: 60 * 60 * 1000,
    gcTime: Infinity,
  });
}

/** The stop list prepared for `searchStops`, rebuilt only when the list changes. */
export function useStopIndex(): StopIndex | undefined {
  const { data } = useStops();
  return useMemo(() => (data === undefined ? undefined : buildStopIndex(data.stops)), [data]);
}

/** Shared with the launch check (app/index.tsx), so its answer fills the same cache entry. */
export const placesQuery = queryOptions({
  queryKey: queryKeys.places,
  queryFn: ({ signal }) => api.getPlaces({ signal }),
});

export function usePlaces() {
  return useQuery(placesQuery);
}

export function useSavePlaces() {
  return useMutation({
    mutationFn: (places: z.input<typeof Places>) => api.putPlaces(places),
    onSuccess: (saved) => {
      queryClient.setQueryData(queryKeys.places, saved);
    },
  });
}

export function useSettings() {
  return useQuery({
    queryKey: queryKeys.settings,
    queryFn: ({ signal }) => api.getSettings({ signal }),
  });
}

export function useSaveSettings() {
  return useMutation({
    mutationFn: (settings: SettingsUpdate) => api.putSettings(settings),
    onSuccess: (saved) => {
      queryClient.setQueryData(queryKeys.settings, saved);
    },
  });
}

export const scheduleItemsQuery = queryOptions({
  queryKey: queryKeys.scheduleItems,
  queryFn: ({ signal }) => api.getScheduleItems({ signal }),
});

export function useScheduleItems() {
  return useQuery(scheduleItemsQuery);
}

const refetchSchedule = () => queryClient.invalidateQueries({ queryKey: queryKeys.scheduleItems });

export function useCreateScheduleItem() {
  return useMutation({
    mutationFn: (item: ScheduleItemInput) => api.createScheduleItem(item),
    onSuccess: refetchSchedule,
  });
}

export function useUpdateScheduleItem() {
  return useMutation({
    mutationFn: ({ id, item }: { id: string; item: ScheduleItemInput }) =>
      api.updateScheduleItem(id, item),
    onSuccess: refetchSchedule,
  });
}

export function useDeleteScheduleItem() {
  return useMutation({
    mutationFn: (id: string) => api.deleteScheduleItem(id),
    onSuccess: refetchSchedule,
  });
}

/**
 * Save the rows the student confirmed in the timetable import, one request each (src/timetable/
 * save.ts). Resolves with what was saved, also after a failure part way; the list is refetched
 * either way.
 */
export function useSaveImportedRows() {
  return useMutation({
    mutationFn: (rows: readonly PreviewRow[]) =>
      saveRows(rows, (item) => api.createScheduleItem(item)),
    onSettled: refetchSchedule,
  });
}

export function useDeleteMyData() {
  return useMutation({ mutationFn: deleteMyData });
}
