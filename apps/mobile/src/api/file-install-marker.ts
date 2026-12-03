import { File, Paths } from 'expo-file-system';
import type { InstallMarker } from './fresh-install';

// An empty file in the app's document directory (OPEN_QUESTIONS Q24). The document directory
// is not cleared by the system to free space (the cache directory is, which would discard the
// device on a full phone), and it is removed with the app. It holds nothing personal.
const marker = new File(Paths.document, 'bustle-installed');

/** Whether this install has launched before (src/api/fresh-install.ts). */
export const fileInstallMarker: InstallMarker = {
  // In a Promise executor, so a native error becomes a rejection rather than a synchronous throw.
  exists: () =>
    new Promise<boolean>((resolve) => {
      resolve(marker.exists);
    }),
  create: () =>
    new Promise<void>((resolve) => {
      if (!marker.exists) marker.create();
      resolve();
    }),
};
