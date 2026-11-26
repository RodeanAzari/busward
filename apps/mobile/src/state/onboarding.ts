import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';

/** The home stop picked during setup, before it is saved with PUT /v1/places. */
export interface HomeStopDraft {
  stop_id: string;
  walk_minutes: number;
}

export interface OnboardingState {
  homeStop: HomeStopDraft | null;
  setHomeStop: (homeStop: HomeStopDraft | null) => void;
  /** Back to a fresh install's state (after "Delete my data"). */
  reset: () => void;
}

/**
 * Small local state for setup (CLAUDE.md §3: Zustand for local state, TanStack Query for server
 * state). In memory only: nothing here is written to storage.
 */
export function createOnboardingStore() {
  return createStore<OnboardingState>()((set) => ({
    homeStop: null,
    setHomeStop: (homeStop) => {
      set({ homeStop });
    },
    reset: () => {
      set({ homeStop: null });
    },
  }));
}

export const onboardingStore = createOnboardingStore();

export function useOnboarding<T>(selector: (state: OnboardingState) => T): T {
  return useStore(onboardingStore, selector);
}
