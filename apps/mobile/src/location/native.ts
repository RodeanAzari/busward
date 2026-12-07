import * as Location from 'expo-location';
import { permissionFrom, type LocationPermission } from './consent';
import type { Fix } from './throttle';

// The app's calls into expo-location. While-in-use only: nothing here asks for "Always" or
// starts a background task (founder decision 2026-12-07). Decisions are in consent.ts,
// throttle.ts and sender.ts (tested); this file only wires them to the platform.

export async function getLocationPermission(): Promise<LocationPermission> {
  return permissionFrom(await Location.getForegroundPermissionsAsync());
}

/** The system prompt. Only ever called from the explanation screen's "Allow" (§8). */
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
