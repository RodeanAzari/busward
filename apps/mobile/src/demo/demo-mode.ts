import type { DemoData } from '@busward/shared';
import type { QueryClient } from '@tanstack/react-query';
import { createStore } from 'zustand/vanilla';
import type { ApiClient } from '../api/client';
import { createDemoClient } from './client';
import { demoShift } from './shift';

// Whether the app is in demo mode, in memory only: reopening the app starts outside the demo,
// and no flag is stored (founder decision 2026-12-01). Entering and leaving drop every cached
// answer, so real and demo data never mix on a screen.

export interface DemoSession {
  readonly data: DemoData;
  /** Recorded instant + shiftMs = the viewer's instant (shift.ts). */
  readonly shiftMs: number;
  readonly client: ApiClient;
}

export interface DemoModeState {
  readonly session: DemoSession | null;
}

export interface DemoModeDeps {
  queryClient: QueryClient;
  now: () => number;
}

export function createDemoMode(deps: DemoModeDeps) {
  const store = createStore<DemoModeState>()(() => ({ session: null }));

  async function swap(session: DemoSession | null): Promise<void> {
    // Cancel first, so no answer in flight from the other side is written back after the clear.
    await deps.queryClient.cancelQueries();
    store.setState({ session });
    deps.queryClient.clear();
  }

  const leave = (): Promise<void> => swap(null);

  return {
    store,
    /** The demo's API client while in the demo, else null. */
    client: (): ApiClient | null => store.getState().session?.client ?? null,
    active: (): boolean => store.getState().session !== null,

    /** Start the demo: the recording's `anchor` maps to now. */
    enter(data: DemoData): Promise<void> {
      const shiftMs = demoShift(data.anchor, deps.now());
      const client = createDemoClient({
        data,
        now: deps.now,
        shift: () => store.getState().session?.shiftMs ?? shiftMs,
        onLeave: () => void leave(),
      });
      return swap({ data, shiftMs, client });
    },

    leave,

    /**
     * Move the demo clock so the recorded instant `atIso` is now ("Send test alert now": the
     * screens then show the moment the alert was sent). Same demo, so the cache is refreshed,
     * not cleared. Returns the new shift.
     */
    async jumpTo(atIso: string): Promise<number | null> {
      const session = store.getState().session;
      if (session === null) return null;
      const shiftMs = demoShift(atIso, deps.now());
      store.setState({ session: { ...session, shiftMs } });
      await deps.queryClient.invalidateQueries();
      return shiftMs;
    },
  };
}

export type DemoMode = ReturnType<typeof createDemoMode>;

/**
 * One client that sends each call to whichever client `pick` returns at that moment. Screens
 * and hooks hold this one (api/instance.ts), so switching to and from the demo is one place.
 */
export function createSwitchingClient(pick: () => ApiClient): ApiClient {
  return {
    putPushToken: (body, o) => pick().putPushToken(body, o),
    getPlaces: (o) => pick().getPlaces(o),
    putPlaces: (body, o) => pick().putPlaces(body, o),
    getScheduleItems: (o) => pick().getScheduleItems(o),
    createScheduleItem: (body, o) => pick().createScheduleItem(body, o),
    updateScheduleItem: (id, body, o) => pick().updateScheduleItem(id, body, o),
    deleteScheduleItem: (id, o) => pick().deleteScheduleItem(id, o),
    getSettings: (o) => pick().getSettings(o),
    putSettings: (body, o) => pick().putSettings(body, o),
    getStops: (o) => pick().getStops(o),
    getToday: (o) => pick().getToday(o),
    reportMissed: (id, o) => pick().reportMissed(id, o),
    skipPlan: (id, o) => pick().skipPlan(id, o),
    deleteDevice: (o) => pick().deleteDevice(o),
    request: (r) => pick().request(r),
  };
}
