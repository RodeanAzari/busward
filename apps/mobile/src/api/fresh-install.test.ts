import { describe, expect, it } from 'vitest';
import { createApiClient } from './client';
import { freshInstallSecretStore, memoryInstallMarker, type InstallMarker } from './fresh-install';
import { memorySecretStore, type SecretStore } from './secret-store';
import { BASE, fakeServer, json } from './testing';

// CLAUDE.md §10.3: "Reinstalling creates a new device; there is no recovery." iOS keeps the
// Keychain (where the secret lives) after an uninstall, but deletes the app's own files, so a
// missing install marker beside a stored secret means a reinstall (OPEN_QUESTIONS Q24).

const OLD = 'old-install-secret';

function launch(
  store: SecretStore,
  marker: InstallMarker,
  server = fakeServer(() => json(200, { places: [] })),
) {
  server.accept(OLD);
  const client = createApiClient({
    baseUrl: BASE,
    fetch: server.fetch,
    secretStore: freshInstallSecretStore(store, marker),
    device: { platform: 'ios', app_version: '0.1.0' },
  });
  return { server, client };
}

describe('a reinstall is a new device (§10.3)', () => {
  it('drops a secret left by an earlier install and registers a new device', async () => {
    const keychain = memorySecretStore(OLD);
    const marker = memoryInstallMarker(false);
    const { server, client } = launch(keychain, marker);

    await client.getPlaces();

    expect(server.registrations()).toBe(1);
    const fresh = await keychain.get();
    expect(fresh).not.toBeNull();
    expect(fresh).not.toBe(OLD);
    expect(server.calls.some((c) => c.authorization === `Bearer ${OLD}`)).toBe(false);
    expect(marker.present()).toBe(true);
  });

  it('keeps the secret on later launches of the same install', async () => {
    const keychain = memorySecretStore();
    const marker = memoryInstallMarker(false);
    const { server, client } = launch(keychain, marker);
    await client.getPlaces();
    const first = await keychain.get();

    // The app is closed and opened again: same keychain, same files, a new process.
    await launch(keychain, marker, server).client.getPlaces();

    expect(server.registrations()).toBe(1);
    expect(await keychain.get()).toBe(first);
  });

  it('registers normally when the marker is there but no device was registered yet', async () => {
    // E.g. the first launch never reached the network.
    const keychain = memorySecretStore();
    const { server, client } = launch(keychain, memoryInstallMarker(true));
    await client.getPlaces();
    expect(server.registrations()).toBe(1);
  });

  it('reports "no secret" to launch routing after a reinstall, so setup starts', async () => {
    const store = freshInstallSecretStore(memorySecretStore(OLD), memoryInstallMarker(false));
    expect(await store.get()).toBeNull();
  });

  it('checks the marker once for a burst of calls', async () => {
    let checks = 0;
    const inner = memoryInstallMarker(false);
    const marker: InstallMarker = {
      exists: () => {
        checks += 1;
        return inner.exists();
      },
      create: () => inner.create(),
    };
    const store = freshInstallSecretStore(memorySecretStore(OLD), marker);
    await Promise.all([store.get(), store.get(), store.get()]);
    expect(checks).toBe(1);
  });

  it('never keeps the old secret when the marker cannot be written, and tries again', async () => {
    const keychain = memorySecretStore(OLD);
    let failures = 1;
    const inner = memoryInstallMarker(false);
    const marker: InstallMarker = {
      exists: () => inner.exists(),
      create: () => {
        if (failures > 0) {
          failures -= 1;
          return Promise.reject(new Error('disk full'));
        }
        return inner.create();
      },
    };
    const store = freshInstallSecretStore(keychain, marker);

    await expect(store.get()).rejects.toThrow('disk full');
    expect(await keychain.get()).toBeNull();

    await store.set('new-secret');
    expect(inner.present()).toBe(true);
    expect(await store.get()).toBe('new-secret');
  });
});
