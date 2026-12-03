import type { SecretStore } from './secret-store';

/**
 * A mark left in the app's own storage on first launch. Unlike the keystore, app storage is
 * removed when the app is uninstalled, on iOS as well as Android.
 */
export interface InstallMarker {
  exists(): Promise<boolean>;
  create(): Promise<void>;
}

/** An in-memory marker, for tests. */
export function memoryInstallMarker(present = false): InstallMarker & { present(): boolean } {
  let value = present;
  return {
    exists: () => Promise.resolve(value),
    create: () => {
      value = true;
      return Promise.resolve();
    },
    present: () => value,
  };
}

/**
 * The device secret store, made to forget a secret left over from an earlier install.
 *
 * iOS keeps Keychain items after the app is uninstalled, so a reinstall would find the old
 * secret and carry on as the old device with its schedule and home stops. CLAUDE.md §10.3 says
 * reinstalling creates a new device. So the first time the secret is needed in this process,
 * if the install marker is missing, any stored secret is cleared and the marker created; the
 * API client then registers a new device. Android removes the keystore item on uninstall, so
 * there this only clears nothing.
 *
 * The secret is cleared before the marker is created: if creating it fails, the error is
 * thrown and the check runs again on the next call, never keeping an old secret by mistake.
 */
export function freshInstallSecretStore(inner: SecretStore, marker: InstallMarker): SecretStore {
  let checked: Promise<void> | null = null;

  function check(): Promise<void> {
    checked ??= (async () => {
      if (await marker.exists()) return;
      await inner.clear();
      await marker.create();
    })().catch((err: unknown) => {
      checked = null;
      throw err;
    });
    return checked;
  }

  return {
    get: async () => {
      await check();
      return inner.get();
    },
    set: async (secret) => {
      await check();
      return inner.set(secret);
    },
    clear: async () => {
      await check();
      return inner.clear();
    },
  };
}
