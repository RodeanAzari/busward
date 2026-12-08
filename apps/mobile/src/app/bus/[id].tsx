import { Redirect } from 'expo-router';
import type { ComponentType } from 'react';

// "Where's my bus" (08) is Phase 2, like the Map tab it is reached from: development builds
// only until the founders ship it. Metro replaces __DEV__ with false in release builds and drops
// this require, so the screen's JavaScript is not in a release bundle; the route stays and
// redirects home.
const Screen: ComponentType | null = __DEV__
  ? // A static import could not be dropped from the bundle; this require can.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('../../map/WheresMyBus') as typeof import('../../map/WheresMyBus')).WheresMyBus
  : null;

export default function WheresMyBusRoute() {
  if (Screen === null) return <Redirect href="/" />;
  return <Screen />;
}
