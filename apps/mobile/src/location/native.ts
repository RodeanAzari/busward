import * as Location from 'expo-location';
import { permissionFrom, type LocationPermission } from './consent';
import type { Fix } from './throttle';

// The app's calls into expo-location. While-in-use only: nothing here asks for "Always" or
// starts a background task (founder decision 2026-12-07). Decisions are in consent.ts,
// throttle.ts and sender.ts (tested); this file only wires them to the platform.

export async function getLocationPermission(): Promise<LocationPermission> {
  return permissionFrom(await Location.getForegroundPermissionsAsync());
}

/**
 * The system prompt. Only ever called right after the student asks for something that needs it
 * (§8): the trip explanation screen's "Allow", or the "Stops near me" button.
 */
export async function requestLocationPermission(): Promise<LocationPermission> {
  return permissionFrom(await Location.requestForegroundPermissionsAsync());
}

/**
 * Watch the phone's position while the app is open. The OS is asked for a point about every
 * 15 s with no distance filter: the 25 m / 60 s rule is applied in throttle.ts, and an OS
 * distance filter would stop the once-a-minute point for a student standing still. A point
 * without an accuracy is dropped (the server needs one). Resolves to a function that stops it.
 */
export async function watchFixes(
  onFix: (fix: Fix) => void,
  onError: (error: unknown) => void,
): Promise<() => void> {
  const sub = await Location.watchPositionAsync(
    {
      accuracy: Location.Accuracy.High,
      timeInterval: 15_000,
      distanceInterval: 0,
      // Never pops up Android's "turn on location services" dialog by itself (never nag).
      mayShowUserSettingsDialog: false,
    },
    (p) => {
      const accuracy = p.coords.accuracy;
      if (accuracy === null || !Number.isFinite(accuracy)) return;
      onFix({
        lat: p.coords.latitude,
        lon: p.coords.longitude,
        accuracyM: accuracy,
        at: p.timestamp,
      });
    },
    (reason) => {
      onError(new Error(reason));
    },
  );
  return () => {
    sub.remove();
  };
}

/** How long "Stops near me" waits for a fresh position before using the last known one. */
export const NEAR_ME_TIMEOUT_MS = 10_000;

/** One balanced-accuracy position for "Stops near me". Never shows Android's settings dialog. */
export async function currentPositionOnce(): Promise<{ lat: number; lon: number }> {
  const p = await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.Balanced,
    mayShowUserSettingsDialog: false,
  });
  return { lat: p.coords.latitude, lon: p.coords.longitude };
}

/** The phone's last fix, if under 10 minutes old and within 500 m accuracy; else null. */
export async function lastKnownPosition(): Promise<{ lat: number; lon: number } | null> {
  const p = await Location.getLastKnownPositionAsync({
    maxAge: 10 * 60_000,
    requiredAccuracy: 500,
  });
  return p === null ? null : { lat: p.coords.latitude, lon: p.coords.longitude };
}
