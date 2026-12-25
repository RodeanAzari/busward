import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import config, {
  APP_ID,
  crashExtraFrom,
  EAS_PROJECT_ID,
  extraFrom,
  LOCATION_PLUGIN,
  PRIVACY_API_TYPES,
  sentryPluginFrom,
} from '../app.config';
import { projectIdFrom } from './notifications/setup';
import { lightTheme } from './theme/tokens';

afterEach(() => {
  vi.unstubAllEnvs();
});

/** Width, height and colour type from a PNG's header (RFC 2083: 2 = RGB, 6 = RGB + alpha). */
function png(path: string) {
  const b = readFileSync(new URL(`../${path}`, import.meta.url));
  expect(b.subarray(1, 4).toString('latin1')).toBe('PNG');
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), colourType: b[25] };
}

describe('app.config.ts', () => {
  const c = config();
  const pluginOptions = (name: string): unknown =>
    c.plugins?.flatMap((p) => (Array.isArray(p) && p[0] === name ? [p[1] as unknown] : []))[0];

  it('has icons in the sizes the stores and Android need (§12.1)', () => {
    // Apple rejects an app icon with an alpha channel.
    expect(c.icon).toBe('./assets/icon.png');
    expect(png('assets/icon.png')).toEqual({ width: 1024, height: 1024, colourType: 2 });
    const layers = c.android?.adaptiveIcon;
    for (const layer of [layers?.foregroundImage, layers?.monochromeImage])
      expect(png(layer ?? '')).toEqual({ width: 1024, height: 1024, colourType: 6 });
    // The status-bar icon is drawn from its alpha channel alone.
    expect(png('assets/notification.png')).toEqual({ width: 96, height: 96, colourType: 6 });
  });

  it('starts on the page colour, with the brand colour behind the icon (DESIGN.md)', () => {
    expect(pluginOptions('expo-splash-screen')).toEqual({
      image: './assets/splash.png',
      imageWidth: 200,
      backgroundColor: lightTheme.colours.bg,
    });
    expect(c.android?.adaptiveIcon?.backgroundColor).toBe(lightTheme.colours.accent);
  });

  it('may send time-sensitive "Leave now" pushes on iOS (§5.4, §12.2)', () => {
    expect(c.ios?.entitlements).toEqual({
      'com.apple.developer.usernotifications.time-sensitive': true,
    });
  });

  it('declares only standard encryption, and no tracking (§12.2)', () => {
    expect(c.ios?.config?.usesNonExemptEncryption).toBe(false);
    expect(c.ios?.privacyManifests?.NSPrivacyTracking).toBe(false);
  });

  it("covers every required-reason API our libraries' own manifests declare (§12.0)", () => {
    const ours = new Set(
      PRIVACY_API_TYPES.flatMap((t) =>
        t.NSPrivacyAccessedAPITypeReasons.map((r) => `${t.NSPrivacyAccessedAPIType} ${r}`),
      ),
    );
    const deps = Object.keys(
      (
        JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
          dependencies: Record<string, string>;
        }
      ).dependencies,
    );
    const declared = new Set<string>();
    for (const dep of deps) {
      const root = fileURLToPath(new URL(`../node_modules/${dep}`, import.meta.url));
      for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
        if (!file.endsWith('PrivacyInfo.xcprivacy')) continue;
        const xml = readFileSync(join(root, file), 'utf8');
        for (const entry of xml.split('NSPrivacyAccessedAPIType</key>').slice(1)) {
          const type = /<string>(NSPrivacyAccessedAPICategory\w+)<\/string>/.exec(entry)?.[1];
          for (const [, reason] of entry.matchAll(/<string>([0-9A-F]{4}\.\d)<\/string>/g))
            declared.add(`${type ?? '?'} ${reason ?? '?'}`);
        }
      }
    }
    expect(declared.size).toBeGreaterThan(0);
    expect([...declared].filter((d) => !ours.has(d))).toEqual([]);
  });

  it('uses one bundle ID for both platforms (DECISIONS 2026-11-26 "Bundle ID")', () => {
    expect(APP_ID).toBe('dev.rodeanazari.bustle');
    expect(c.ios?.bundleIdentifier).toBe(APP_ID);
    expect(c.android?.package).toBe(APP_ID);
  });

  it('is iPhone only for v1 (CLAUDE.md §12.2)', () => {
    expect(c.ios?.supportsTablet).toBe(false);
  });

  it('keeps iOS App Transport Security on (§10.2)', () => {
    expect(c.ios?.infoPlist?.NSAppTransportSecurity).toBeUndefined();
  });

  it('turns off Android backup and cleartext traffic (§10.2)', () => {
    expect(c.android?.allowBackup).toBe(false);
    expect(c.plugins).toContainEqual([
      'expo-build-properties',
      { android: { usesCleartextTraffic: false } },
    ]);
  });

  it('blocks the Android permissions the app does not use (§12.0)', () => {
    expect(c.android?.blockedPermissions).toEqual([
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      'android.permission.FOREGROUND_SERVICE_LOCATION',
    ]);
  });

  // Founder decision 2026-12-07: location while the app is open only. Checked against
  // `npx expo config --type introspect` on 2026-12-07 (expo-location 58.0.24): Android gets
  // ACCESS_FINE_LOCATION and ACCESS_COARSE_LOCATION only; iOS gets only
  // NSLocationWhenInUseUsageDescription and no "location" background mode.
  it('adds expo-location for "While using" only: no Always, background or service (§12.3)', () => {
    expect(c.plugins).toContainEqual(['expo-location', LOCATION_PLUGIN]);
    const { locationWhenInUsePermission, ...rest } = LOCATION_PLUGIN;
    // A specific purpose, not the plugin's generic "Allow Busward to access your location".
    expect(locationWhenInUsePermission).toMatch(/trip/);
    expect(locationWhenInUsePermission).toMatch(/walk to the bus stop/);
    // Every other option is off: `false` deletes the plugin's default text for that prompt.
    expect(Object.values(rest)).toEqual(Object.keys(rest).map(() => false));
    expect(Object.keys(rest).sort()).toEqual([
      'isAndroidBackgroundLocationEnabled',
      'isAndroidForegroundServiceEnabled',
      'isIosBackgroundLocationEnabled',
      'locationAlwaysAndWhenInUsePermission',
      'locationAlwaysPermission',
      'locationFullAccuracyPermission',
      'motionUsagePermission',
    ]);
    expect(c.ios?.infoPlist?.UIBackgroundModes).toBeUndefined();
  });

  it('builds store releases without the dev client, on the deployed API, with a new number each', () => {
    const eas = JSON.parse(readFileSync(new URL('../eas.json', import.meta.url), 'utf8')) as {
      cli: { appVersionSource: string };
      build: Record<string, Record<string, unknown> & { env?: Record<string, string> }>;
    };
    const production = eas.build.production;
    expect(production?.developmentClient).toBeUndefined();
    expect(production?.distribution).toBeUndefined(); // "internal" builds cannot go to a store
    expect(production?.autoIncrement).toBe(true);
    expect(eas.cli.appVersionSource).toBe('remote');
    expect(extraFrom(production?.env?.BUSTLE_API_URL)).toEqual({
      apiBaseUrl: 'https://bustle-api.fly.dev',
    });
  });

  it('bakes the deployed HTTPS API into preview builds, which run without a dev server', () => {
    const eas = JSON.parse(readFileSync(new URL('../eas.json', import.meta.url), 'utf8')) as {
      build: Record<string, { developmentClient?: boolean; env?: Record<string, string> }>;
    };
    const preview = eas.build.preview;
    expect(preview?.developmentClient).toBeUndefined();
    expect(extraFrom(preview?.env?.BUSTLE_API_URL)).toEqual({
      apiBaseUrl: 'https://bustle-api.fly.dev',
    });
  });

  it('adds MapLibre with the platform location engine, not Google Play services', () => {
    expect(c.plugins).toContainEqual([
      '@maplibre/maplibre-react-native',
      { android: { locationEngine: 'default' } },
    ]);
  });

  it('sets only the icon of expo-notifications: no background remote notifications (§12.0)', () => {
    expect(pluginOptions('expo-notifications')).toEqual({
      icon: './assets/notification.png',
      color: lightTheme.colours.accent,
    });
  });

  it('reads the Firebase file from EAS when set, else the local git-ignored copy', () => {
    expect(c.android?.googleServicesFile).toBe('./google-services.json');
    vi.stubEnv('GOOGLE_SERVICES_JSON', '/eas/secret/google-services.json');
    expect(config().android?.googleServicesFile).toBe('/eas/secret/google-services.json');
  });

  it('ships iOS and Android only', () => {
    expect(c.platforms).toEqual(['ios', 'android']);
  });

  it('reads the API base URL from BUSTLE_API_URL at build time', () => {
    vi.stubEnv('BUSTLE_API_URL', 'https://api.example.test/');
    expect(config().extra).toMatchObject({ apiBaseUrl: 'https://api.example.test' });
  });

  it('links the EAS project in the place the app reads it for its push token', () => {
    expect(c.owner).toBe('bustle');
    expect(projectIdFrom({ expoConfig: { extra: c.extra } })).toBe(EAS_PROJECT_ID);
  });

  it('holds the bundle ID in one file only', () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        // google-services.json is Firebase's own git-ignored file and must name the package.
        if (
          ['node_modules', '.expo', 'dist', 'android', 'ios', 'google-services.json'].includes(name)
        )
          continue;
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (!name.endsWith('.test.ts') && readFileSync(path, 'utf8').includes(APP_ID))
          hits.push(path.slice(root.length));
      }
    };
    walk(root);
    expect(hits).toEqual(['app.config.ts']);
  });
});

describe('extraFrom', () => {
  it('leaves the URL out when unset or empty (Expo would turn a null into {})', () => {
    expect(extraFrom(undefined)).toEqual({});
    expect(extraFrom('')).toEqual({});
  });

  it('accepts HTTPS and drops a trailing slash', () => {
    expect(extraFrom('https://api.example.test/')).toEqual({
      apiBaseUrl: 'https://api.example.test',
    });
    expect(extraFrom('https://api.example.test/v1')).toEqual({
      apiBaseUrl: 'https://api.example.test/v1',
    });
  });

  it('rejects plain HTTP and anything that is not a URL', () => {
    expect(() => extraFrom('http://api.example.test')).toThrow(/https/);
    expect(() => extraFrom('api.example.test')).toThrow(/not a valid URL/);
  });
});

describe('Sentry (founder decision 2026-12-23)', () => {
  const DSN = 'https://abc123@o1.ingest.de.sentry.io/42';

  it('has no DSN unless the build sets one, and refuses a malformed one', () => {
    expect(crashExtraFrom(undefined)).toEqual({});
    expect(crashExtraFrom('')).toEqual({});
    expect(crashExtraFrom(DSN)).toEqual({ sentryDsn: DSN });
    expect(() => crashExtraFrom('http://abc123@o1.ingest.de.sentry.io/42')).toThrow(/https/);
    expect(() => crashExtraFrom('https://o1.ingest.de.sentry.io/42')).toThrow(/DSN/);
  });

  it('uploads source maps only when the token, organisation and project are all set', () => {
    const env = { SENTRY_AUTH_TOKEN: 'token', SENTRY_ORG: 'org', SENTRY_PROJECT: 'app' };
    expect(sentryPluginFrom(env)).toEqual({
      organization: 'org',
      project: 'app',
      disableAutoUpload: false,
    });
    for (const missing of Object.keys(env))
      expect(sentryPluginFrom({ ...env, [missing]: undefined })).toEqual({
        disableAutoUpload: true,
      });
  });

  it('never puts the upload token in the config, which ships in the app', () => {
    vi.stubEnv('SENTRY_AUTH_TOKEN', 'very-secret-token');
    vi.stubEnv('SENTRY_ORG', 'org');
    vi.stubEnv('SENTRY_PROJECT', 'app');
    expect(JSON.stringify(config())).not.toContain('very-secret-token');
  });
});
