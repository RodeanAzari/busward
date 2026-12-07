import { Redirect } from 'expo-router';
import type { ComponentType } from 'react';

// The Map tab (P2-8) is Phase 2: development builds only until the founders ship it. Metro
// replaces __DEV__ with false in release builds and drops this require, so the map screen's
// JavaScript is not in a release bundle; the route stays and redirects home, and the tab is
// hidden from the bar (_layout.tsx). MapLibre's native library is in every build that has the
// dependency, used or not.
const Screen: ComponentType | null = __DEV__
  ? // A static import could not be dropped from the bundle; this require can.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('../../map/MapScreen') as typeof import('../../map/MapScreen')).MapScreen
  : null;

export default function MapTab() {
  if (Screen === null) return <Redirect href="/" />;
  return <Screen />;
}
