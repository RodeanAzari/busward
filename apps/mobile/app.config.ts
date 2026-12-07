import type { ExpoConfig } from 'expo/config';

// Founder's interim pick (DECISIONS.md 2026-11-26 "Bundle ID"). This is the only place the ID
// is set. It becomes permanent once registered with Apple or Google: ask the founders before
// any App Store Connect or Play Console registration, TestFlight or Play upload; they may
// switch to a better ID first.
export const APP_ID = 'dev.rodeanazari.bustle';

/**
 * The EAS project `@bustle/bustle`, owned by the Expo organisation `bustle` (DECISIONS.md
 * 2026-11-27 "EAS project"). Not a secret. The app reads it to get its Expo push token.
 */
export const EAS_OWNER = 'bustle';
export const EAS_PROJECT_ID = '654f884f-451f-4f6b-93c2-15ce0ed1ead1';

/**
 * The API base URL is not a secret, but it differs per environment, so it comes from
 * BUSTLE_API_URL at build time. Only HTTPS is accepted (CLAUDE.md §10.2). Unset is allowed
 * until the app calls the API (M6 onboarding). Unset leaves the key out of `extra`: Expo's
 * config serialisation turns a null into `{}`.
 */
export function extraFrom(value: string | undefined): { apiBaseUrl?: string } {
  if (value === undefined || value === '') return {};
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('BUSTLE_API_URL is not a valid URL');
  }
  if (url.protocol !== 'https:') throw new Error('BUSTLE_API_URL must use https://');
  return { apiBaseUrl: url.toString().replace(/\/$/, '') };
}

/**
 * Live re-planning on trips, "While using" only (founder decision 2026-12-07). Android gets fine
 * and coarse location from the library; iOS gets only the when-in-use purpose string. No
 * "Always", no background modes, no foreground service, no motion or temporary full-accuracy
 * prompts (`false` removes the plugin's default text for each).
 */
export const LOCATION_PLUGIN = {
  locationWhenInUsePermission:
    'Bustle uses your location during a trip, while the app is open, to work out how long your walk to the bus stop is and re-plan your leave time.',
  locationAlwaysAndWhenInUsePermission: false,
  locationAlwaysPermission: false,
  locationFullAccuracyPermission: false,
  motionUsagePermission: false,
  isIosBackgroundLocationEnabled: false,
  isAndroidBackgroundLocationEnabled: false,
  isAndroidForegroundServiceEnabled: false,
} as const;

/**
 * MapLibre (Map tab, P2-8; DECISIONS 2026-12-07 "Map"). Native versions are the library's
 * defaults (Android 13.6.1, 16 KB pages since 11.5.0; iOS 6.31.0). Android uses the platform's
 * own location engine, not Google Play services. MapLibre Native has no telemetry.
 */
export const MAPLIBRE_PLUGIN = { android: { locationEngine: 'default' } } as const;

export default function config(): ExpoConfig {
  return {
    name: 'Bustle',
    slug: 'bustle',
    owner: EAS_OWNER,
    scheme: 'bustle',
    version: '0.1.0',
    platforms: ['ios', 'android'],
    orientation: 'portrait',
    // userInterfaceStyle is left at Expo's default, light; the app has only a light theme.
    ios: {
      bundleIdentifier: APP_ID,
      supportsTablet: false,
      // App Transport Security is left at its default (HTTPS only): no NSAppTransportSecurity.
    },
    android: {
      package: APP_ID,
      allowBackup: false,
      // Firebase config for Android push (FCM), from the Firebase project "Bustle". Not in git:
      // EAS builds get it from the file variable GOOGLE_SERVICES_JSON (a path); local builds
      // read ./google-services.json. The FCM V1 key is separate and lives in EAS credentials only.
      googleServicesFile: process.env.GOOGLE_SERVICES_JSON ?? './google-services.json',
      // Declared by Expo's template or expo-file-system but unused: the timetable picker uses the
      // system file picker, which needs no storage permission (§12.0: no unused permissions).
      // VIBRATE stays until a device build shows leave alerts still vibrate without it.
      // Location is "While using" only (DECISIONS 2026-12-07): expo-location adds none of the
      // last two with the options below; they are blocked so no library can add them either.
      blockedPermissions: [
        'android.permission.SYSTEM_ALERT_WINDOW',
        'android.permission.READ_EXTERNAL_STORAGE',
        'android.permission.WRITE_EXTERNAL_STORAGE',
        'android.permission.ACCESS_BACKGROUND_LOCATION',
        'android.permission.FOREGROUND_SERVICE_LOCATION',
      ],
    },
    plugins: [
      'expo-router',
      'expo-splash-screen',
      // Adds only the iOS push entitlement (aps-environment). No background remote notifications,
      // no sounds. Android permissions come from the library: POST_NOTIFICATIONS and
      // RECEIVE_BOOT_COMPLETED (DECISIONS.md 2026-11-25, M6 onboarding).
      'expo-notifications',
      ['expo-build-properties', { android: { usesCleartextTraffic: false } }],
      ['expo-location', LOCATION_PLUGIN],
      ['@maplibre/maplibre-react-native', MAPLIBRE_PLUGIN],
    ],
    extra: { ...extraFrom(process.env.BUSTLE_API_URL), eas: { projectId: EAS_PROJECT_ID } },
  };
}
