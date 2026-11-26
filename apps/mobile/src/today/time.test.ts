import { describe, expect, it } from 'vitest';
import {
  formatClock,
  formatDayHeading,
  formatSecsOfDay,
  meridiemOf,
  minutesUntil,
  shiftInstant,
  torontoSecsOfDay,
} from './time';

// Every time shown is on the Toronto clock (CLAUDE.md §4.2), whatever zone the phone is in.

describe('formatClock', () => {
  it('shows Toronto time, not UTC, in standard time (UTC−5)', () => {
    expect(formatClock('2026-11-26T13:40:00Z')).toBe('8:40');
    expect(meridiemOf('2026-11-26T13:40:00Z')).toBe('a.m.');
  });

  it('shows Toronto time in daylight time (UTC−4)', () => {
    expect(formatClock('2026-07-02T12:40:00Z')).toBe('8:40');
  });

  it('crosses the DST change days correctly', () => {
    // 2026-03-08: clocks go 2:00 → 3:00. 07:30Z is 3:30 EDT (2:30 EST does not exist).
    expect(formatClock('2026-03-08T07:30:00Z')).toBe('3:30');
    // 2026-11-01: clocks go 2:00 → 1:00. 06:30Z is 1:30 EST, the second 1:30.
    expect(formatClock('2026-11-01T06:30:00Z')).toBe('1:30');
  });

  it('noon is 12 p.m. and midnight is 12 a.m.', () => {
    expect(formatClock('2026-11-26T17:00:00Z')).toBe('12:00');
    expect(meridiemOf('2026-11-26T17:00:00Z')).toBe('p.m.');
    expect(formatClock('2026-11-27T05:00:00Z')).toBe('12:00');
    expect(meridiemOf('2026-11-27T05:00:00Z')).toBe('a.m.');
    expect(torontoSecsOfDay('2026-11-27T05:00:00Z')).toBe(0);
  });

  it('a bus after midnight shows its clock time (service day 25:10 is 1:10)', () => {
    expect(formatClock('2026-11-27T06:10:00Z')).toBe('1:10');
  });
});

describe('formatSecsOfDay', () => {
  it.each([
    [0, '12:00'],
    [9.5 * 3600, '9:30'],
    [13 * 3600 + 5 * 60, '1:05'],
    [86_400, '12:00'],
  ])('%i → %s', (secs, text) => {
    expect(formatSecsOfDay(secs)).toBe(text);
  });
});

describe('minutesUntil', () => {
  const now = Date.parse('2026-11-26T13:20:00Z');
  it('rounds down, so a countdown never promises time that is not there', () => {
    expect(minutesUntil('2026-11-26T13:32:59Z', now)).toBe(12);
    expect(minutesUntil('2026-11-26T13:20:30Z', now)).toBe(0);
  });
  it('is negative once the time has passed', () => {
    expect(minutesUntil('2026-11-26T13:19:30Z', now)).toBe(-1);
  });
});

describe('shiftInstant', () => {
  it('moves later for a positive shift and earlier for a negative one', () => {
    expect(shiftInstant('2026-11-26T13:40:00Z', 180)).toBe('2026-11-26T13:43:00.000Z');
    expect(shiftInstant('2026-11-26T13:40:00Z', -240)).toBe('2026-11-26T13:36:00.000Z');
  });
});

describe('formatDayHeading', () => {
  it('names the weekday of the date itself, not of a UTC instant', () => {
    expect(formatDayHeading('2026-11-26')).toBe('Thursday, November 26');
    expect(formatDayHeading('2026-11-29')).toBe('Sunday, November 29');
    expect(formatDayHeading('2027-01-04')).toBe('Monday, January 4');
  });
  it('leaves anything that is not a date as it is', () => {
    expect(formatDayHeading('soon')).toBe('soon');
  });
});
