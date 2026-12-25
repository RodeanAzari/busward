import type { ScheduleItem } from '@busward/shared';
import { describe, expect, it } from 'vitest';
import { classDetail, place, sortClasses, timeRange, weekdaysShort } from './class-summary';

const h = (hours: number, minutes = 0) => hours * 3600 + minutes * 60;

const item = (over: Partial<ScheduleItem>): ScheduleItem => ({
  id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
  label: 'Calculus',
  building_code: 'NS',
  room: '145',
  weekdays: [1, 3, 5],
  start_secs: h(9, 30),
  end_secs: h(10, 30),
  first_date: '2027-01-06',
  last_date: '2027-04-08',
  interval_weeks: 1,
  exdates: [],
  kind: 'class',
  ...over,
});

describe('weekdaysShort', () => {
  it('names ISO weekdays Monday first, whatever order they were saved in', () => {
    expect(weekdaysShort([5, 1, 3])).toBe('Mon, Wed, Fri');
    expect(weekdaysShort([7])).toBe('Sun');
    expect(weekdaysShort([2, 4])).toBe('Tue, Thu');
  });

  it("does not reorder the caller's array", () => {
    const days = [5, 1];
    weekdaysShort(days);
    expect(days).toEqual([5, 1]);
  });

  it('fails loudly on a day that is not 1–7 rather than printing nothing', () => {
    expect(() => weekdaysShort([0])).toThrow();
    expect(() => weekdaysShort([8])).toThrow();
  });
});

describe('timeRange', () => {
  it('writes a.m./p.m. once when both ends share it', () => {
    expect(timeRange(h(9, 30), h(10, 30))).toBe('9:30 to 10:30 a.m.');
    expect(timeRange(h(14, 30), h(16, 30))).toBe('2:30 to 4:30 p.m.');
  });

  it('writes both markers across noon', () => {
    expect(timeRange(h(11, 30), h(12, 30))).toBe('11:30 a.m. to 12:30 p.m.');
  });

  it('reads noon as 12 p.m. and a class ending at midnight as 12 a.m.', () => {
    expect(timeRange(h(12), h(13))).toBe('12:00 to 1:00 p.m.');
    expect(timeRange(h(22), 86_400)).toBe('10:00 p.m. to 12:00 a.m.');
  });

  it('pads minutes and handles the first minute of the day', () => {
    expect(timeRange(0, h(0, 5))).toBe('12:00 to 12:05 a.m.');
    expect(timeRange(h(8, 5), h(8, 55))).toBe('8:05 to 8:55 a.m.');
  });
});

describe('classDetail', () => {
  it('joins days, times and place, as on 04-check-classes', () => {
    expect(classDetail(item({}))).toBe('Mon, Wed, Fri · 9:30 to 10:30 a.m. · NS 145');
  });

  it('leaves the room out when there is none', () => {
    expect(place({ building_code: 'SSC', room: null })).toBe('SSC');
  });
});

describe('sortClasses', () => {
  it('orders by first weekday, then start time, then name, without changing the input', () => {
    const items = [
      item({ id: 'a', label: 'Psych', weekdays: [2], start_secs: h(14, 30), end_secs: h(16) }),
      item({ id: 'b', label: 'Stats', weekdays: [4, 2], start_secs: h(11, 30), end_secs: h(12) }),
      item({ id: 'c', label: 'Calc', weekdays: [5, 1], start_secs: h(9, 30) }),
      item({ id: 'd', label: 'Bio', weekdays: [2], start_secs: h(11, 30), end_secs: h(12) }),
    ];
    expect(sortClasses(items).map((i) => i.id)).toEqual(['c', 'd', 'b', 'a']);
    expect(items.map((i) => i.id)).toEqual(['a', 'b', 'c', 'd']);
  });
});
