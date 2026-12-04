import { strings } from '../strings';
import { fill } from '../strings/format';

// Setup order (DESIGN.md "Navigation"): Welcome → Home stop → Add classes → Check classes →
// Turn on alerts → Today. Welcome is not a numbered step; the other four are "Step n of 4".

export const routes = {
  welcome: '/welcome',
  homeStop: '/home-stop',
  addClasses: '/add-classes',
  checkClasses: '/check-classes',
  alerts: '/turn-on-alerts',
  today: '/today',
  // Built on another branch (manual class entry, M6). Typed routes are off, so plain strings.
  newClass: '/class/new',
  // Timetable import (M8): the upload screen reached from Schedule, and the preview.
  importTimetable: '/import',
  importPreview: '/import/preview',
  importPreviewFromOnboarding: '/import/preview?from=onboarding',
} as const;

export function editClassRoute(id: string): string {
  return `/class/${encodeURIComponent(id)}`;
}

export const STEP_COUNT = 4;

export type StepNumber = 1 | 2 | 3 | 4;

/** "Step 2 of 4". */
export function stepLabel(step: StepNumber): string {
  return fill(strings.onboarding.stepOf, { step, total: STEP_COUNT });
}

/** The four progress bars: true where the bar is filled (this step and the ones before). */
export function progressBars(step: StepNumber): boolean[] {
  return Array.from({ length: STEP_COUNT }, (_, i) => i < step);
}

/**
 * Where a launch starts. There is no local "onboarded" flag (that needs a storage dependency,
 * OPEN_QUESTIONS Q24), so it is derived from what the server holds for this device:
 * - no device secret: a fresh install, so Welcome (and no network call);
 * - no home stop yet: Welcome;
 * - a home stop but no classes: resume at "Add your classes";
 * - both: setup is done, so Today.
 * If the server cannot be reached, an install that has a device is sent to Today, which must
 * work offline (CLAUDE.md §8); sending it back through setup would hide its last-known plan.
 */
export type LaunchState =
  | { hasSecret: false }
  | { hasSecret: true; setup: { places: number; items: number } | 'unreachable' };

export function launchRoute(state: LaunchState): string {
  if (!state.hasSecret) return routes.welcome;
  if (state.setup === 'unreachable') return routes.today;
  if (state.setup.places === 0) return routes.welcome;
  if (state.setup.items === 0) return routes.addClasses;
  return routes.today;
}

/**
 * Step 2's buttons under the upload panel: "Continue" only once at least one class exists;
 * until then, typing classes in by hand.
 */
export function addClassesActions(itemCount: number | undefined): {
  primary: 'enterByHand' | 'continue';
  secondary: 'addAnother' | null;
} {
  return itemCount !== undefined && itemCount > 0
    ? { primary: 'continue', secondary: 'addAnother' }
    : { primary: 'enterByHand', secondary: null };
}

/** "Looks right" needs at least one class: with none there is nothing to time alerts to. */
export function canConfirmClasses(itemCount: number | undefined): boolean {
  return itemCount !== undefined && itemCount > 0;
}
