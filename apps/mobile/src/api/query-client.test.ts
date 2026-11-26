import { describe, expect, it } from 'vitest';
import { createOnboardingStore } from '../state/onboarding';
import { ApiClientError } from './errors';
import { createQueryClient, deleteMyData, queryKeys } from './query-client';

function seeded() {
  const queryClient = createQueryClient();
  queryClient.setQueryData(queryKeys.places, { places: [{ stop_id: 'RICHCHE2' }] });
  queryClient.setQueryData(queryKeys.scheduleItems, { items: [] });
  const store = createOnboardingStore();
  store.getState().setHomeStop({ stop_id: 'RICHCHE2', walk_minutes: 4 });
  return { queryClient, store };
}

describe('deleteMyData (CLAUDE.md §2.4 #14, §9)', () => {
  it('deletes on the server, then wipes cached answers and local setup state', async () => {
    const { queryClient, store } = seeded();
    const order: string[] = [];
    await deleteMyData({
      api: {
        deleteDevice: () => {
          // Nothing local may be wiped before the server has confirmed.
          order.push(
            `delete, cache ${queryClient.getQueryCache().getAll().length > 0 ? 'full' : 'empty'}`,
          );
          return Promise.resolve();
        },
      },
      queryClient,
      resetLocalState: () => {
        order.push('reset');
        store.getState().reset();
      },
    });
    expect(order).toEqual(['delete, cache full', 'reset']);
    expect(queryClient.getQueryCache().getAll()).toEqual([]);
    expect(store.getState().homeStop).toBeNull();
  });

  it('keeps everything local when the server call fails, so the student can retry', async () => {
    const { queryClient, store } = seeded();
    const offline = new ApiClientError('network', 'network', 'Could not reach the server');
    await expect(
      deleteMyData({
        api: { deleteDevice: () => Promise.reject(offline) },
        queryClient,
        resetLocalState: () => {
          store.getState().reset();
        },
      }),
    ).rejects.toBe(offline);
    expect(queryClient.getQueryData(queryKeys.places)).toBeDefined();
    expect(store.getState().homeStop).not.toBeNull();
  });
});

describe('createQueryClient', () => {
  it('never retries writes and retries reads only when it can help', () => {
    const options = createQueryClient().getDefaultOptions();
    expect(options.mutations?.retry).toBe(false);
    const retry = options.queries?.retry;
    if (typeof retry !== 'function') throw new Error('expected a retry function');
    expect(retry(0, new ApiClientError('network', 'network', 'x'))).toBe(true);
    expect(retry(0, new ApiClientError('http', 'unknown_stop', 'x', 422))).toBe(false);
  });
});
