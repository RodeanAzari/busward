import { describe, expect, it } from 'vitest';
import { ScheduleItemInput } from '../../../../packages/shared/src/api';
import {
  addDays,
  DEFAULT_RANGE_WEEKS,
  defaultDateRange,
  formatDate,
  isIsoDate,
  transitToday,
} from './dates';

describe('transitToday', () => {
  // All dates are in America/Toronto (CLAUDE.md §4.2), whatever the phone's zone.
  it('is the Toronto date, not the UTC date, late in the evening', () => {
    // 2026-11-25 23:30 in Toronto (EST, UTC-5) is already 2026-11-26 in UTC.
    expect(transitToday(new Date('2026-11-26T04:30:00Z'))).toBe('2026-11-25');
    expect(transitToday(new Date('2026-11-26T05:00:00Z'))).toBe('2026-11-26');
  });

  it('follows daylight time (UTC-4 in summer)', () => {
    expect(transitToday(new Date('2026-07-01T03:59:00Z'))).toBe('2026-06-30');
    expect(transitToday(new Date('2026-07-01T04:00:00Z'))).toBe('2026-07-01');
  });
});

describe('isIsoDate', () => {
  it.each(['2026-11-25', '2028-02-29', '2026-12-31'])('accepts %s', (d) => {
    expect(isIsoDate(d)).toBe(true);
  });
  it.each([
    '2027-02-29',
    '2026-13-01',
    '2026-11-31',
    '2026-1-5',
    '26-11-25',
    '',
    '2026/11/25',
    ' 2026-11-25',
  ])('rejects %s', (d) => {
    expect(isIsoDate(d)).toBe(false);
  });
});

describe('addDays', () => {
  it('crosses month, year and leap day', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
  it('is not thrown off by the DST change (dates have no time of day)', () => {
    expect(addDays('2026-11-01', 1)).toBe('2026-11-02');
    expect(addDays('2027-03-14', 1)).toBe('2027-03-15');
  });
});

describe('defaultDateRange', () => {
  // Founder answer to Q28 (2026-12-03): a typed class runs to the end of the term. Dates from
  // Western's sessional dates (data/campus/academic-calendar.json): Fall classes Sep 9 – Dec 9,
  // 2026; Winter Jan 4 – Apr 9, 2027; Summer May 3 – Aug 13, 2027.
  const range = (today: string) => defaultDateRange(today);

  it('during a term: today to the last day of classes', () => {
    expect(range('2026-12-03')).toEqual({ firstDate: '2026-12-03', lastDate: '2026-12-09' });
    expect(range('2027-02-15')).toEqual({ firstDate: '2027-02-15', lastDate: '2027-04-09' });
  });

  it('on the first and last day of classes', () => {
    expect(range('2026-09-09')).toEqual({ firstDate: '2026-09-09', lastDate: '2026-12-09' });
    expect(range('2026-12-09')).toEqual({ firstDate: '2026-12-09', lastDate: '2026-12-09' });
    expect(range('2027-04-09')).toEqual({ firstDate: '2027-04-09', lastDate: '2027-04-09' });
  });

  it('before a term or in exams and the break: the whole next term', () => {
    expect(range('2026-09-01')).toEqual({ firstDate: '2026-09-09', lastDate: '2026-12-09' });
    expect(range('2026-12-10')).toEqual({ firstDate: '2027-01-04', lastDate: '2027-04-09' });
    expect(range('2027-01-03')).toEqual({ firstDate: '2027-01-04', lastDate: '2027-04-09' });
    expect(range('2027-04-10')).toEqual({ firstDate: '2027-05-03', lastDate: '2027-08-13' });
  });

  it('past the last term in the calendar: 16 whole weeks from today', () => {
    expect(DEFAULT_RANGE_WEEKS).toBe(16);
    const r = range('2027-08-14');
    expect(r.firstDate).toBe('2027-08-14');
    // 16 weeks = 112 days, counting both ends.
    expect(addDays(r.firstDate, 111)).toBe(r.lastDate);
  });

  it('is a range the server accepts', () => {
    for (const today of ['2026-12-03', '2026-12-10', '2027-08-14']) {
      const r = range(today);
      const ok = ScheduleItemInput.safeParse({
        label: 'x',
        building_code: 'X',
        weekdays: [1],
        start_secs: 0,
        end_secs: 60,
        first_date: r.firstDate,
        last_date: r.lastDate,
      }).success;
      expect(ok).toBe(true);
    }
  });
});

describe('formatDate', () => {
  it('writes the month as a word', () => {
    expect(formatDate('2026-11-05')).toBe('Nov 5, 2026');
    expect(formatDate('2027-01-31')).toBe('Jan 31, 2027');
  });
  it('shows text that is not a date as typed', () => {
    expect(formatDate('2026-13-01')).toBe('2026-13-01');
  });
});
