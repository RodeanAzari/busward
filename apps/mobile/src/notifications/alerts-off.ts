import { createStore } from 'zustand/vanilla';
import type { Permission } from './setup';

// "Alerts are off" (CLAUDE.md §5.5: the app still works as a Today screen; one gentle prompt,
// never nag). Pure parts; the screens and the device storage are in AlertsOff.tsx and
// alerts-off-storage.ts.

/**
 * Today's card: only when the phone has refused notifications, the student has not dismissed it
 * on this phone, and not in the demo (its panel handles notifications for the test alert, and
 * the demo sends no leave alerts). `permission` and `dismissed` are null until known; the card
 * stays hidden until both are, so it never flashes up and away.
 */
export function showAlertsOffCard(state: {
  permission: Permission | null;
  dismissed: boolean | null;
  demo: boolean;
}): boolean {
  return state.permission === 'denied' && state.dismissed === false && !state.demo;
}

/**
 * Settings' quiet line: whenever the phone refuses notifications, dismissed or not, since it is
 * where a student goes to look. Not in the demo.
 */
export function showAlertsOffLine(state: {
  permission: Permission | null;
  demo: boolean;
}): boolean {
  return state.permission === 'denied' && !state.demo;
}

/** Where the dismissal is kept on the phone. Tests use an in-memory one. */
export interface DismissalStorage {
  read(): Promise<boolean>;
  write(): Promise<void>;
}

export interface DismissalState {
  /** Null until read from storage. */
  readonly dismissed: boolean | null;
}

/**
 * The card's dismissal, read once and kept in memory. A failed read counts as dismissed: a
 * storage fault must not bring the card back on every launch (never nag). A failed write still
 * hides the card for this session.
 */
export function createDismissal(storage: DismissalStorage) {
  const store = createStore<DismissalState>()(() => ({ dismissed: null }));
  let loading: Promise<void> | null = null;
  return {
    store,
    /** Reads storage the first time it is called; later calls do nothing. */
    load(): Promise<void> {
      loading ??= storage.read().then(
        (dismissed) => {
          // A dismissal made while the read was in flight wins.
          if (store.getState().dismissed !== true) store.setState({ dismissed });
        },
        () => {
          store.setState({ dismissed: true });
        },
      );
      return loading;
    },
    /** Hides the card at once and for good. Rejects only if storage failed to save it. */
    dismiss(): Promise<void> {
      store.setState({ dismissed: true });
      return storage.write();
    },
  };
}

export type Dismissal = ReturnType<typeof createDismissal>;

/** An in-memory storage, for tests. */
export function memoryDismissalStorage(initial = false): DismissalStorage & { saved: boolean } {
  const s = {
    saved: initial,
    read: () => Promise.resolve(s.saved),
    write: () => {
      s.saved = true;
      return Promise.resolve();
    },
  };
  return s;
}
