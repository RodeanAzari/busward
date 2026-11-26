import { describe, expect, it } from 'vitest';
import { Place } from '../../../../packages/shared/src/api';
import {
  canStep,
  clampToBounds,
  minutesShort,
  minutesSpoken,
  stepValue,
  walkMinutes as w,
} from './stepper';

describe('walkMinutes bounds', () => {
  // The server is the spec: a value the stepper allows must be one the API accepts, and the
  // default must match the server's default (CLAUDE.md §2.3: default 4).
  const accepts = (walk_minutes: number) => Place.safeParse({ stop_id: 's', walk_minutes }).success;

  it('every value the stepper can reach is accepted by the server', () => {
    expect(accepts(w.min)).toBe(true);
    expect(accepts(w.max)).toBe(true);
  });

  it('the server rejects one step past each bound, so the bounds are not too tight', () => {
    expect(accepts(w.min - w.step)).toBe(false);
    expect(accepts(w.max + w.step)).toBe(false);
  });

  it('starts at the server default of 4', () => {
    expect(w.initial).toBe(4);
    expect(Place.parse({ stop_id: 's' }).walk_minutes).toBe(w.initial);
  });
});

describe('stepping', () => {
  it('moves one step each way inside the bounds', () => {
    expect(stepValue(4, 1, w)).toBe(5);
    expect(stepValue(4, -1, w)).toBe(3);
  });

  it('stops at the bounds instead of overshooting', () => {
    expect(stepValue(w.max, 1, w)).toBe(w.max);
    expect(stepValue(w.min, -1, w)).toBe(w.min);
    expect(canStep(w.max, 1, w)).toBe(false);
    expect(canStep(w.min, -1, w)).toBe(false);
  });

  it('can still step one away from each bound', () => {
    expect(canStep(w.max - 1, 1, w)).toBe(true);
    expect(canStep(w.min + 1, -1, w)).toBe(true);
    expect(stepValue(w.max - 1, 1, w)).toBe(w.max);
  });

  it('a larger step that would cross a bound does not move', () => {
    const b = { min: 0, max: 10, step: 5 };
    expect(canStep(7, 1, b)).toBe(false);
    expect(stepValue(7, 1, b)).toBe(7);
    expect(stepValue(5, 1, b)).toBe(10);
  });

  it('pulls an out-of-range value back inside', () => {
    expect(clampToBounds(99, w)).toBe(w.max);
    expect(clampToBounds(-3, w)).toBe(w.min);
    expect(stepValue(99, -1, w)).toBe(59);
  });
});

describe('minute wording', () => {
  it('shows the short form', () => {
    expect(minutesShort(4)).toBe('4 min');
  });

  it('speaks singular only for exactly one minute', () => {
    expect(minutesSpoken(1)).toBe('1 minute');
    expect(minutesSpoken(0)).toBe('0 minutes');
    expect(minutesSpoken(4)).toBe('4 minutes');
  });
});
