import type { ExpoConfig } from 'expo/config';

// TEMPORARY (DECISIONS.md 2026-11-25 "M6 start"): the final name and bundle ID wait on the
// founders (H3). This is the only place the ID is set. Replace it before the first EAS build
// that goes to TestFlight or the Play closed track.
export const APP_ID = 'dev.bustle.placeholder';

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

export default function config(): ExpoConfig {
  return {
    name: 'Bustle',
    slug: 'bustle',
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
    },
    plugins: [
      'expo-router',
      'expo-splash-screen',
      // Adds only the iOS push entitlement (aps-environment). No background remote notifications,
      // no sounds. Android permissions come from the library: POST_NOTIFICATIONS and
      // RECEIVE_BOOT_COMPLETED (DECISIONS.md 2026-11-25, M6 onboarding).
      'expo-notifications',
      ['expo-build-properties', { android: { usesCleartextTraffic: false } }],
    ],
    extra: extraFrom(process.env.BUSTLE_API_URL),
  };
}
