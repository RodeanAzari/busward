import { createStore } from 'zustand/vanilla';

// "Use my location on trips" (founder decision 2026-12-07; CLAUDE.md §2.4 Ride mode, §8 "ask
// at the moment it is needed, after explaining why", §9 principle 3). Pure rules; the screens
// are app/trip-location.tsx and the Settings row, the platform calls are in native.ts.

/**
 * The student's choice on this phone:
 * - `unset`: never answered the explanation screen.
 * - `on`: said "Allow" there, or turned the Settings switch on.
 * - `off`: said "Not now" there, or turned the switch off. Sending stops at once.
 */
export type LocationPref = 'unset' | 'on' | 'off';

/**
 * The phone's while-in-use location permission. `blocked`: refused and the phone will not ask
 * again, so only its settings can change it.
 */
export type LocationPermission = 'granted' | 'undetermined' | 'denied' | 'blocked';

/** From expo-location's permission answer. */
export function permissionFrom(p: { status: string; canAskAgain: boolean }): LocationPermission {
  if (p.status === 'granted') return 'granted';
  if (!p.canAskAgain) return 'blocked';
  return p.status === 'denied' ? 'denied' : 'undetermined';
}

/**
 * Only once the student said yes to sending positions on trips (the explanation screen's
 * "Allow", or the Settings switch after it), and the phone grants location. A grant made for
 * something else ("Stops near me", or the phone's own settings) does not count: the student was
 * told then that their location stays on the phone (§9 principle 3; DECISIONS 2026-12-07).
 * "On by default" (§2.4) means Allow on the explanation needs no second step.
 */
export function sendingAllowed(s: {
  pref: LocationPref | null;
  permission: LocationPermission | null;
  demo: boolean;
}): boolean {
  return !s.demo && s.pref === 'on' && s.permission === 'granted';
}

/**
 * Open the explanation screen by itself: only the first time a trip window is open with the app
 * on screen, and only if the student has never answered it and the phone can still ask or
 * already allows location (granted for "Stops near me": Allow then turns sending on without a
 * second system prompt). Never after a "Not now" or a refusal (never nag); Settings can still
 * turn it on.
 */
export function shouldOfferExplainer(s: {
  pref: LocationPref | null;
  permission: LocationPermission | null;
  demo: boolean;
  windowOpen: boolean;
}): boolean {
  return (
    !s.demo &&
    s.windowOpen &&
    s.pref === 'unset' &&
    (s.permission === 'undetermined' || s.permission === 'granted')
  );
}

/** What the Settings switch shows. */
export function switchValue(s: {
  pref: LocationPref | null;
  permission: LocationPermission | null;
}): boolean {
  return s.pref === 'on' && s.permission === 'granted';
}

export type SwitchAction = 'turn_off' | 'turn_on' | 'explain' | 'open_settings';

/**
 * What flipping the Settings switch does. Turning on shows the explanation first when the
 * student has never answered it (even if the phone already allows location, §9 principle 3) or
 * when the phone has not allowed it (§8); if the phone will not ask again, its settings page is
 * the only way.
 */
export function onSwitch(
  next: boolean,
  permission: LocationPermission | null,
  pref: LocationPref | null,
): SwitchAction {
  if (!next) return 'turn_off';
  if (pref !== 'on' && pref !== 'off') return 'explain';
  if (permission === 'granted') return 'turn_on';
  if (permission === 'blocked') return 'open_settings';
  return 'explain';
}

/** Where the choice is kept on the phone. It holds only the choice, never a position. */
export interface PrefStorage {
  read(): Promise<LocationPref>;
  write(pref: 'on' | 'off'): Promise<void>;
  clear(): Promise<void>;
}

export interface PrefState {
  /** Null until read from storage. */
  readonly pref: LocationPref | null;
}

/**
 * The choice, read once and kept in memory. A failed read counts as `off`: a storage fault must
 * neither send a position nor bring the explanation back (never nag). A failed write still holds
 * the new choice for this session.
 */
export function createLocationPref(storage: PrefStorage) {
  const store = createStore<PrefState>()(() => ({ pref: null }));
  let loading: Promise<void> | null = null;
  return {
    store,
    /** Reads storage the first time it is called; later calls do nothing. */
    load(): Promise<void> {
      loading ??= storage.read().then(
        (pref) => {
          // A choice made while the read was in flight wins.
          if (store.getState().pref === null) store.setState({ pref });
        },
        () => {
          if (store.getState().pref === null) store.setState({ pref: 'off' });
        },
      );
      return loading;
    },
    /** Takes effect at once; rejects only if storage failed to save it. */
    set(pref: 'on' | 'off'): Promise<void> {
      store.setState({ pref });
      return storage.write(pref);
    },
    /** "Delete my data": back to never asked. */
    async reset(): Promise<void> {
      store.setState({ pref: 'unset' });
      await storage.clear();
    },
  };
}

export type LocationPrefHandle = ReturnType<typeof createLocationPref>;

/** An in-memory storage, for tests. `writes` records every value written. */
export function memoryPrefStorage(initial: LocationPref = 'unset') {
  const s = {
    saved: initial,
    writes: [] as string[],
    read: () => Promise.resolve(s.saved),
    write: (pref: 'on' | 'off') => {
      s.saved = pref;
      s.writes.push(pref);
      return Promise.resolve();
    },
    clear: () => {
      s.saved = 'unset';
      return Promise.resolve();
    },
  };
  return s;
}
