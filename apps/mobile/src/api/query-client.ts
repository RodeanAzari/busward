import { QueryClient } from '@tanstack/react-query';
import type { ApiClient } from './client';
import { shouldRetryQuery } from './errors';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: shouldRetryQuery },
      // A write is never repeated by itself; the screen offers "try again".
      mutations: { retry: false },
    },
  });
}

export const queryKeys = {
  stops: ['stops'],
  places: ['places'],
  settings: ['settings'],
  scheduleItems: ['schedule-items'],
} as const;

/**
 * "Delete my data" (CLAUDE.md §2.4 #14, §9): delete the device on the server, forget the secret,
 * then drop every cached server answer and local setup state. Queries in flight are cancelled
 * first so none writes a stale answer back. If the server call fails, nothing local is wiped
 * and the error is thrown, so the student can try again.
 */
export async function deleteMyData(deps: {
  api: Pick<ApiClient, 'deleteDevice'>;
  queryClient: QueryClient;
  /** Awaited: a local wipe that fails is thrown, so the student sees it and can retry. */
  resetLocalState: () => void | Promise<void>;
}): Promise<void> {
  await deps.queryClient.cancelQueries();
  await deps.api.deleteDevice();
  deps.queryClient.clear();
  await deps.resetLocalState();
}
