import { describe, expect, it } from 'vitest';
import { en } from './en';
import { fill } from './format';

describe('fill', () => {
  it('replaces every placeholder, including repeats', () => {
    expect(fill('{a} then {b} then {a}', { a: 1, b: 'two' })).toBe('1 then two then 1');
  });

  it('leaves text without placeholders unchanged', () => {
    expect(fill('Live · on time', {})).toBe('Live · on time');
  });

  it('throws on a missing value instead of showing the placeholder', () => {
    expect(() => fill('{minutes} min late', {})).toThrow('{minutes}');
  });

  it('fills zero (a falsy value) rather than treating it as missing', () => {
    expect(fill(en.components.stepper.valueShort, { value: 0 })).toBe('0 min');
  });
});
