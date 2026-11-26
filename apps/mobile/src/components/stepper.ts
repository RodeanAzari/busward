import { strings } from '../strings';
import { fill } from '../strings/format';

export type StepperBounds = {
  readonly min: number;
  readonly max: number;
  readonly step: number;
};

/**
 * "Minutes to walk to this stop" (CLAUDE.md §2.3, default 4). Bounds match the server's `Place`
 * schema in packages/shared (`walk_minutes` 0–60, default 4); a test keeps them in step.
 */
export const walkMinutes = { min: 0, max: 60, step: 1, initial: 4 } as const;

export function clampToBounds(value: number, b: StepperBounds): number {
  return Math.min(b.max, Math.max(b.min, value));
}

export function canStep(value: number, direction: 1 | -1, b: StepperBounds): boolean {
  return direction === 1 ? value + b.step <= b.max : value - b.step >= b.min;
}

/**
 * The value after one press. An out-of-range value is first pulled inside the bounds; at a
 * bound it stays put rather than overshooting.
 */
export function stepValue(value: number, direction: 1 | -1, b: StepperBounds): number {
  const v = clampToBounds(value, b);
  return canStep(v, direction, b) ? v + direction * b.step : v;
}

/** What the stepper shows: "4 min". */
export function minutesShort(value: number): string {
  return fill(strings.components.stepper.valueShort, { value });
}

/** What a screen reader says: "1 minute", "4 minutes". */
export function minutesSpoken(value: number): string {
  const s = strings.components.stepper;
  return fill(value === 1 ? s.valueOne : s.valueOther, { value });
}
