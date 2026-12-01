import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../api/client';
import { queryKeys } from '../api/query-client';
import { createDemoMode, createSwitchingClient } from './demo-mode';
import { ANCHOR, demoRecording, LEAVE_NOW } from './fixtures';

// Entering and leaving the demo must never let real and demo answers share the cache, and the
// one client the screens hold must follow the switch on every call.

const START = Date.parse('2026-12-07T15:00:00Z');
const realPlaces = { places: [{ stop_id: 'REALSTOP', walk_minutes: 3, label: null }] };

function setup() {
  const queryClient = new QueryClient();
  let now = START;
  const demoMode = createDemoMode({ queryClient, now: () => now });
  const getPlaces = vi.fn(() => Promise.resolve(realPlaces));
  const server = { getPlaces } as unknown as ApiClient;
  const api = createSwitchingClient(() => demoMode.client() ?? server);
  return {
    queryClient,
    demoMode,
    api,
    getPlaces,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('demo mode', () => {
  it('starts outside the demo', () => {
    const { demoMode } = setup();
    expect(demoMode.active()).toBe(false);
    expect(demoMode.client()).toBeNull();
  });

  it('entering drops the real answers and routes calls to the demo', async () => {
    const { queryClient, demoMode, api, getPlaces } = setup();
    queryClient.setQueryData(queryKeys.places, realPlaces);
    queryClient.setQueryData(['today'], { real: true });

    await demoMode.enter(demoRecording());

    expect(demoMode.active()).toBe(true);
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect((await api.getPlaces()).places[0]?.stop_id).toBe('ADELOSG1');
    expect(getPlaces).not.toHaveBeenCalled();
  });

  it('leaving drops the demo answers and routes calls back to the server', async () => {
    const { queryClient, demoMode, api, getPlaces } = setup();
    await demoMode.enter(demoRecording());
    queryClient.setQueryData(queryKeys.places, await api.getPlaces());

    await demoMode.leave();

    expect(demoMode.active()).toBe(false);
    expect(queryClient.getQueryData(queryKeys.places)).toBeUndefined();
    expect(await api.getPlaces()).toEqual(realPlaces);
    expect(getPlaces).toHaveBeenCalledOnce();
  });

  it('"Delete my data" in the demo leaves it', async () => {
    const { demoMode, api } = setup();
    await demoMode.enter(demoRecording());
    await api.deleteDevice();
    await vi.waitFor(() => {
      expect(demoMode.active()).toBe(false);
    });
  });

  it('starts the recording at the viewer’s now', async () => {
    const { demoMode } = setup();
    await demoMode.enter(demoRecording());
    const shift = demoMode.store.getState().session?.shiftMs ?? NaN;
    expect(Date.parse(ANCHOR) + shift).toBe(START);
  });

  it('jumping moves the demo clock to the alert’s moment and refreshes, keeping the demo', async () => {
    const { queryClient, demoMode, api, advance } = setup();
    await demoMode.enter(demoRecording());
    advance(90_000);
    queryClient.setQueryData(['today'], await api.getToday());

    const shift = await demoMode.jumpTo(LEAVE_NOW.at);

    expect(Date.parse(LEAVE_NOW.at) + (shift ?? NaN)).toBe(START + 60_000);
    expect(queryClient.getQueryState(['today'])?.isInvalidated).toBe(true);
    expect((await api.getToday()).commutes[0]?.monitor?.phase).toBe('LEAVE_SENT');
  });

  it('jumping outside the demo does nothing', async () => {
    const { demoMode } = setup();
    expect(await demoMode.jumpTo(LEAVE_NOW.at)).toBeNull();
    expect(demoMode.active()).toBe(false);
  });
});
