import { Redirect } from 'expo-router';
import type { ComponentType } from 'react';

// Development-only component gallery (CLAUDE.md §10.2: nothing dev-only reachable in release).
// Metro replaces __DEV__ with false in release builds and folds this branch away before it
// collects dependencies, so ../dev/Gallery and its sample strings are not in a release bundle
// (checked with `expo export`). The route itself still exists there and only redirects home.
const Gallery: ComponentType | null = __DEV__
  ? // A static import could not be dropped from the bundle; this require can.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('../dev/Gallery') as typeof import('../dev/Gallery')).Gallery
  : null;

export default function DevGallery() {
  if (Gallery === null) return <Redirect href="/" />;
  return <Gallery />;
}
