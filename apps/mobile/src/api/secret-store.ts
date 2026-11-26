/**
 * Where the device secret is kept. In the app this is the platform keystore
 * (`secure-secret-store.ts`, CLAUDE.md §10.2); tests use `memorySecretStore`.
 */
export interface SecretStore {
  get(): Promise<string | null>;
  set(secret: string): Promise<void>;
  clear(): Promise<void>;
}

/** An in-memory store, for tests. */
export function memorySecretStore(initial: string | null = null): SecretStore {
  let value = initial;
  return {
    get: () => Promise.resolve(value),
    set: (secret) => {
      value = secret;
      return Promise.resolve();
    },
    clear: () => {
      value = null;
      return Promise.resolve();
    },
  };
}
