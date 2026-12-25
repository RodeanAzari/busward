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
 * Crash reporting (Sentry, founder decision 2026-12-23), all set at build time as EAS environment
 * variables. SENTRY_DSN says where reports go; it can only send, so it is not a secret. Unset, the
 * app reports nothing. Development builds never report (src/crash/options.ts).
 */
export function crashExtraFrom(dsn: string | undefined): { sentryDsn?: string } {
  if (dsn === undefined || dsn === '') return {};
  if (!/^https:\/\/[^/@\s]+@[^/@\s]+\/\d+$/.test(dsn))
    throw new Error('SENTRY_DSN is not a valid https:// DSN');
  return { sentryDsn: dsn };
}

/**
 * The build uploads source maps only when it has SENTRY_AUTH_TOKEN (a secret, read from the
 * environment by Sentry's scripts, never written here) and the organisation and project.
 * Otherwise the upload is off, so builds work before Sentry is set up.
 */
export function sentryPluginFrom(env: {
  SENTRY_AUTH_TOKEN?: string | undefined;
  SENTRY_ORG?: string | undefined;
  SENTRY_PROJECT?: string | undefined;
}): { organization?: string; project?: string; disableAutoUpload: boolean } {
  const { SENTRY_AUTH_TOKEN: token, SENTRY_ORG: organization, SENTRY_PROJECT: project } = env;
  if (!token || !organization || !project) return { disableAutoUpload: true };
  return { organization, project, disableAutoUpload: false };
}

/**
 * Apple's required-reason APIs (§12.0), gathered from the manifests of the libraries we ship
 * (React Native, expo-notifications, expo-file-system): Apple does not read the manifest of a
 * library linked statically. appConfig.test.ts fails when a library declares one missing here.
 */
export const PRIVACY_API_TYPES = [
  {
    NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults',
    NSPrivacyAccessedAPITypeReasons: ['CA92.1'],
  },
  {
    NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp',
    NSPrivacyAccessedAPITypeReasons: ['0A2A.1', '3B52.1', 'C617.1'],
  },
  {
    NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace',
    NSPrivacyAccessedAPITypeReasons: ['E174.1', '85F4.1'],
  },
  {
    NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime',
    NSPrivacyAccessedAPITypeReasons: ['35F9.1'],
  },
];

/** `accent` and `bg` in src/theme/tokens.ts (a test keeps them equal). */
const ACCENT = '#6D28D9';
const PAGE = '#F7F3FF';

/**
 * Live re-planning on trips, "While using" only (founder decision 2026-12-07). Android gets fine
 * and coarse location from the library; iOS gets only the when-in-use purpose string. No
 * "Always", no background modes, no foreground service, no motion or temporary full-accuracy
 * prompts (`false` removes the plugin's default text for each).
 */
export const LOCATION_PLUGIN = {
  locationWhenInUsePermission:
    'Busward uses your location during a trip, while the app is open, to work out how long your walk to the bus stop is and re-plan your leave time.',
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
    name: 'Busward',
    slug: 'bustle',
    owner: EAS_OWNER,
    scheme: 'bustle',
    version: '0.1.0',
    platforms: ['ios', 'android'],
    orientation: 'portrait',
    // Drawn from design/icon/*.svg.
    icon: './assets/icon.png',
    // userInterfaceStyle is left at Expo's default, light; the app has only a light theme.
    ios: {
      bundleIdentifier: APP_ID,
      supportsTablet: false,
      // "Leave now" pushes are time-sensitive (§5.4); iOS ignores the level without this.
      entitlements: { 'com.apple.developer.usernotifications.time-sensitive': true },
      // Only standard HTTPS encryption (§12.2 export compliance).
      config: { usesNonExemptEncryption: false },
      privacyManifests: {
        NSPrivacyTracking: false,
        NSPrivacyAccessedAPITypes: PRIVACY_API_TYPES,
      },
      // App Transport Security is left at its default (HTTPS only): no NSAppTransportSecurity.
    },
    android: {
      package: APP_ID,
      allowBackup: false,
      adaptiveIcon: {
        foregroundImage: './assets/adaptive-foreground.png',
        monochromeImage: './assets/adaptive-monochrome.png',
        backgroundColor: ACCENT,
      },
      // Firebase config for Android push (FCM), from the Firebase project "Busward". Not in git:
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
      [
        'expo-splash-screen',
        { image: './assets/splash.png', imageWidth: 200, backgroundColor: PAGE },
      ],
      // Adds only the iOS push entitlement (aps-environment). No background remote notifications,
      // no sounds. Android permissions come from the library: POST_NOTIFICATIONS and
      // RECEIVE_BOOT_COMPLETED (DECISIONS.md 2026-11-25, M6 onboarding).
      // The icon and colour are Android's status-bar icon.
      ['expo-notifications', { icon: './assets/notification.png', color: ACCENT }],
      ['expo-build-properties', { android: { usesCleartextTraffic: false } }],
      ['expo-location', LOCATION_PLUGIN],
      ['@maplibre/maplibre-react-native', MAPLIBRE_PLUGIN],
      [
        '@sentry/react-native',
        sentryPluginFrom({
          SENTRY_AUTH_TOKEN: process.env.SENTRY_AUTH_TOKEN,
          SENTRY_ORG: process.env.SENTRY_ORG,
          SENTRY_PROJECT: process.env.SENTRY_PROJECT,
        }),
      ],
    ],
    extra: {
      ...extraFrom(process.env.BUSTLE_API_URL),
      ...crashExtraFrom(process.env.SENTRY_DSN),
      eas: { projectId: EAS_PROJECT_ID },
    },
  };
}
