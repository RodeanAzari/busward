import type { TodayResponse } from '@bustle/shared';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState, Linking, StyleSheet, Text } from 'react-native';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { api, demoMode, queryClient } from '../api/instance';
import { sendPosition } from '../api/position';
import { todayKeys } from '../api/today';
import { ListGroup, ListRow } from '../components/ListRow';
import { SectionLabel } from '../components/TabScreen';
import { useDemoActive } from '../demo/ui';
import { strings } from '../strings';
import { lightTheme as theme } from '../theme/tokens';
import { useNow } from '../today/useActive';
import {
  onSwitch,
  sendingAllowed,
  shouldOfferExplainer,
  switchValue,
  type LocationPermission,
} from './consent';
import { getLocationPermission, watchFixes } from './native';
import { createPositionSender } from './sender';
import { locationPref } from './storage';
import { activeTripWindow } from './trip-window';

// Live re-planning on trips, "While using" only (founder decision 2026-12-07). The rules are in
// consent.ts, trip-window.ts, throttle.ts and sender.ts (tested); this file wires them to the
// app. Positions are never logged, stored or cached: they pass from the watcher to the sender,
// which keeps the last one in memory only.

const s = strings.tripLocation;

/** The route of the explanation screen (app/trip-location.tsx). */
export const tripLocationRoute = '/trip-location';

/** Never a position, token or body in a log (CLAUDE.md §8): the error's name only. */
function warn(what: string, error: unknown) {
  if (__DEV__) console.warn(what, error instanceof Error ? error.name : typeof error);
}

// ---- Permission, checked again whenever the app comes back to the foreground.

const permissionStore = createStore<{ permission: LocationPermission | null }>()(() => ({
  permission: null,
}));

export function refreshLocationPermission(): Promise<void> {
  return getLocationPermission().then(
    (permission) => {
      permissionStore.setState({ permission });
    },
    (error: unknown) => {
      warn('Location permission check failed', error);
    },
  );
}

export function setLocationPermission(permission: LocationPermission): void {
  permissionStore.setState({ permission });
}

export function useLocationConsent() {
  const permission = useStore(permissionStore, (st) => st.permission);
  const pref = useStore(locationPref.store, (st) => st.pref);
  useEffect(() => {
    void locationPref.load();
  }, []);
  return { permission, pref };
}

function useForeground(): boolean {
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      setForeground(state === 'active');
    });
    return () => {
      sub.remove();
    };
  }, []);
  return foreground;
}

// ---- Sending.

const sender = createPositionSender({
  // The demo has no server plans; the sender is never started in it, and this is a backstop.
  send: (planId, body) =>
    demoMode.active() ? Promise.resolve('failed') : sendPosition(api, planId, body),
  now: () => Date.now(),
  onAccepted: () => {
    void queryClient.invalidateQueries({ queryKey: todayKeys.today });
  },
});

/** Today's answer as already cached by the daily screens. Never fetches by itself. */
function useCachedToday(): TodayResponse | undefined {
  return useQuery({
    queryKey: todayKeys.today,
    queryFn: ({ signal }) => api.getToday({ signal }),
    enabled: false,
  }).data;
}

/**
 * Mounted once, at the root. Watches the phone's position only while the app is in the
 * foreground, today has an outbound commute in its trip window, the student allows it, and not
 * in the demo; stops as soon as any of those ends. Renders nothing.
 */
export function TripLocationSender() {
  const foreground = useForeground();
  const demo = useDemoActive();
  const { permission, pref } = useLocationConsent();
  const now = useNow(foreground);
  const today = useCachedToday();
  const stopped = useStore(sender.store, (st) => st.stopped);

  useEffect(() => {
    if (foreground) void refreshLocationPermission();
  }, [foreground]);

  const window = activeTripWindow(today, now);
  const planId =
    foreground &&
    window !== null &&
    !stopped.includes(window.planId) &&
    sendingAllowed({ pref, permission, demo })
      ? window.planId
      : null;

  useEffect(() => {
    if (planId === null) return;
    let live = true;
    let stop: (() => void) | null = null;
    watchFixes(
      (fix) => {
        if (live) void sender.offer(planId, fix);
      },
      (error) => {
        warn('Location watch error', error);
      },
    ).then(
      (fn) => {
        if (live) stop = fn;
        else fn();
      },
      (error: unknown) => {
        // Location services off, or permission withdrawn: nothing is sent.
        warn('Location watch failed', error);
      },
    );
    return () => {
      live = false;
      stop?.();
      sender.forget();
    };
  }, [planId]);

  return null;
}

// ---- The explanation, offered by itself once (Today).

let offeredThisSession = false;

/**
 * On Today: the first time a trip window is open with the app on screen, open the explanation
 * once. If the student leaves it without answering, it may be offered again after a restart.
 */
export function useOfferTripLocation(today: TodayResponse, now: number, active: boolean) {
  const demo = useDemoActive();
  const { permission, pref } = useLocationConsent();
  const windowOpen = activeTripWindow(today, now) !== null;
  const offer = active && shouldOfferExplainer({ pref, permission, demo, windowOpen });
  useEffect(() => {
    if (!offer || offeredThisSession) return;
    offeredThisSession = true;
    router.push(tripLocationRoute);
  }, [offer]);
}

// ---- Settings.

/** "Use my location on trips". Hidden in the demo, which never sends a position. */
export function TripLocationRow() {
  const demo = useDemoActive();
  const { permission, pref } = useLocationConsent();
  const [openFailed, setOpenFailed] = useState(false);
  useEffect(() => {
    void refreshLocationPermission();
  }, []);
  if (demo) return null;

  const value = switchValue({ pref, permission });
  const detail =
    permission === 'blocked' && pref !== 'off'
      ? s.settingsBlocked
      : value
        ? s.settingsOnDetail
        : s.settingsOffDetail;

  const onValueChange = (next: boolean) => {
    setOpenFailed(false);
    switch (onSwitch(next, permission, pref)) {
      case 'turn_off':
      case 'turn_on':
        locationPref.set(next ? 'on' : 'off').catch((error: unknown) => {
          warn('Saving the location choice failed', error);
        });
        break;
      case 'explain':
        router.push(tripLocationRoute);
        break;
      case 'open_settings':
        // On once the phone allows it, so coming back from its settings needs no second step.
        locationPref.set('on').catch((error: unknown) => {
          warn('Saving the location choice failed', error);
        });
        Linking.openSettings().catch((error: unknown) => {
          warn('Opening settings failed', error);
          setOpenFailed(true);
        });
        break;
    }
  };

  return (
    <>
      <SectionLabel>{s.settingsSection}</SectionLabel>
      <ListGroup>
        <ListRow title={s.settingsRow} detail={detail} toggle={{ value, onValueChange }} />
      </ListGroup>
      {openFailed && (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {s.openFailed}
        </Text>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  error: { ...theme.type.body, color: theme.colours.warn },
});
