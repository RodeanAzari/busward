import { describe, expect, it } from 'vitest';
import { classCount, classDetail, dateWithDay, dayHeading } from './labels';

describe('schedule labels', () => {
  it('counts classes in words', () => {
    expect(classCount(0)).toBe('No classes');
    expect(classCount(1)).toBe('1 class');
    expect(classCount(2)).toBe('2 classes');
  });

  it('says "Today" only for today, else the next date on that weekday', () => {
    expect(dayHeading('2026-11-26', '2026-11-26')).toBe('Today, Nov 26, 2026');
    expect(dayHeading('2026-12-01', '2026-11-26')).toBe('Next Tuesday, Dec 1, 2026');
  });

  it('writes dates with their weekday', () => {
    expect(dateWithDay('2026-12-01')).toBe('Tue, Dec 1, 2026');
  });

  it('gives times with am or pm and the place', () => {
    expect(
      classDetail({ start_secs: 41_400, end_secs: 45_000, building_code: 'MC', room: '110' }),
    ).toBe('11:30 am to 12:30 pm · MC 110');
    expect(
      classDetail({ start_secs: 52_200, end_secs: 59_400, building_code: 'SSC', room: null }),
    ).toBe('2:30 pm to 4:30 pm · SSC');
  });
});
