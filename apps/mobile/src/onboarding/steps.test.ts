import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  addClassesActions,
  canConfirmClasses,
  editClassRoute,
  launchRoute,
  progressBars,
  routes,
  stepLabel,
} from './steps';

describe('launchRoute (no stored "onboarded" flag; derived from the server, DECISIONS M6)', () => {
  it('a fresh install starts at Welcome without asking the server', () => {
    expect(launchRoute({ hasSecret: false })).toBe(routes.welcome);
  });

  it('a device with no home stop starts setup again, even if it has classes', () => {
    expect(launchRoute({ hasSecret: true, setup: { places: 0, items: 0 } })).toBe(routes.welcome);
    expect(launchRoute({ hasSecret: true, setup: { places: 0, items: 3 } })).toBe(routes.welcome);
  });

  it('a home stop but no classes resumes at "Add your classes"', () => {
    expect(launchRoute({ hasSecret: true, setup: { places: 1, items: 0 } })).toBe(
      routes.addClasses,
    );
  });

  it('a stop and at least one class means setup is done: Today, not setup again', () => {
    expect(launchRoute({ hasSecret: true, setup: { places: 1, items: 1 } })).toBe(routes.today);
    expect(launchRoute({ hasSecret: true, setup: { places: 3, items: 60 } })).toBe(routes.today);
  });

  it('offline at launch, an install with a device goes to Today (offline view, §8)', () => {
    expect(launchRoute({ hasSecret: true, setup: 'unreachable' })).toBe(routes.today);
  });
});

describe('routes', () => {
  it('every setup route is a screen in the (onboarding) stack', () => {
    const dir = new URL('../app/(onboarding)/', import.meta.url);
    const screens = readdirSync(dir)
      .filter((f) => f.endsWith('.tsx') && !f.startsWith('_'))
      .map((f) => `/${f.replace(/\.tsx$/, '')}`)
      .sort();
    expect(screens).toEqual(
      [
        routes.welcome,
        routes.homeStop,
        routes.addClasses,
        routes.checkClasses,
        routes.alerts,
      ].sort(),
    );
  });

  it('Today is a tab', () => {
    const dir = new URL('../app/(tabs)/', import.meta.url);
    expect(readdirSync(dir)).toContain(`${routes.today.slice(1)}.tsx`);
  });

  it('class entry and edit are addressed by path, with the ID escaped', () => {
    expect(routes.newClass).toBe('/class/new');
    expect(editClassRoute('7c9e6679-7425-40de-944b-e07fc1f90ae7')).toBe(
      '/class/7c9e6679-7425-40de-944b-e07fc1f90ae7',
    );
    expect(editClassRoute('a/b')).toBe('/class/a%2Fb');
  });
});

describe('step header', () => {
  it('says "Step n of 4"', () => {
    expect(stepLabel(1)).toBe('Step 1 of 4');
    expect(stepLabel(4)).toBe('Step 4 of 4');
  });

  it('fills one bar per step reached, as on 02–05', () => {
    expect(progressBars(1)).toEqual([true, false, false, false]);
    expect(progressBars(3)).toEqual([true, true, true, false]);
    expect(progressBars(4)).toEqual([true, true, true, true]);
  });
});

describe('class steps', () => {
  it('Add your classes offers only entry by hand until a class exists', () => {
    expect(addClassesActions(undefined)).toEqual({ primary: 'enterByHand', secondary: null });
    expect(addClassesActions(0)).toEqual({ primary: 'enterByHand', secondary: null });
    expect(addClassesActions(1)).toEqual({ primary: 'continue', secondary: 'addAnother' });
  });

  it('"Looks right" needs at least one class (nothing to time alerts to otherwise)', () => {
    expect(canConfirmClasses(undefined)).toBe(false);
    expect(canConfirmClasses(0)).toBe(false);
    expect(canConfirmClasses(1)).toBe(true);
  });
});
