import { readFileSync } from 'node:fs';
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

  it('waits for a local wipe kept on the phone (keystore) and reports one that fails', async () => {
    const { queryClient } = seeded();
    const stored = new Set(['bustle.feedback_plans']);
    await deleteMyData({
      api: { deleteDevice: () => Promise.resolve() },
      queryClient,
      resetLocalState: async () => {
        await new Promise((r) => setTimeout(r, 1));
        stored.clear();
      },
    });
    // Done means wiped: not still in flight when "Delete my data" says it finished.
    expect(stored.size).toBe(0);

    const fault = new Error('keystore');
    await expect(
      deleteMyData({
        api: { deleteDevice: () => Promise.resolve() },
        queryClient,
        resetLocalState: () => Promise.reject(fault),
      }),
    ).rejects.toBe(fault);
  });

  it('the app’s delete wipes the feedback memory, location choice and new-term reminder too (instance.ts)', () => {
    // instance.ts loads React Native, so it cannot run here; its delete is read as source.
    const source = readFileSync(new URL('./instance.ts', import.meta.url), 'utf8');
    const start = source.indexOf('export function deleteMyData');
    const body = source.slice(start, source.indexOf('\n}\n', start));
    expect(start).toBeGreaterThan(-1);
    expect(body).toMatch(
      /resetLocalState:[\s\S]*return Promise\.all\(\[\s*feedbackMemory\.clear\(\),\s*locationPref\.reset\(\),\s*newTermReminder\.cancel\(\),?\s*\]\)/,
    );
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
