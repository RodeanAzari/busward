import { describe, expect, it } from 'vitest';
import { heroStacks, heroStackAboveScale, scaledWidth } from './scale';

describe('heroStacks', () => {
  it('keeps the side-by-side layout at default and slightly larger text', () => {
    expect(heroStacks(1)).toBe(false);
    expect(heroStacks(heroStackAboveScale)).toBe(false);
  });

  it('stacks once text passes the threshold, and at the largest sizes', () => {
    expect(heroStacks(heroStackAboveScale + 0.01)).toBe(true);
    expect(heroStacks(3.1)).toBe(true);
  });
});

describe('scaledWidth', () => {
  it('grows with the text', () => {
    expect(scaledWidth(46, 2)).toBe(92);
    expect(scaledWidth(46, 1.25)).toBe(58); // 57.5 rounds up so text is never cut by a pixel
  });

  it('never shrinks below the designed width when text is set smaller', () => {
    expect(scaledWidth(46, 0.85)).toBe(46);
  });
});
