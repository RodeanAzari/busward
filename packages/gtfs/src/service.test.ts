import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { servicesOn, versionFor, type CalendarRule } from './service.ts';
import { parseStaticZip } from './static.ts';

const date = (s: string) => Temporal.PlainDate.from(s);

// Real LTC calendar (schedule from 2026-11-29): service 2 is weekdays; on 2026-12-25 it is
// removed and holiday service 6 added; on 2027-01-01 service 30 replaces it.
const feed = parseStaticZip(
  new Uint8Array(
    readFileSync(new URL('../../../data/fixtures/ltc/2026-11-24/static.zip', import.meta.url)),
  ),
);
const on = (d: string) => [...servicesOn(date(d), feed.calendar, feed.calendarDates)].sort();

describe('servicesOn (real LTC calendar)', () => {
  it("runs weekday service plus that day's added services on a Monday", () => {
    expect(on('2026-11-30')).toEqual(['11802', '2', '3302', '3602']);
  });

  it("runs only holiday service on Christmas and New Year's Day", () => {
    expect(on('2026-12-25')).toEqual(['6']);
    expect(on('2027-01-01')).toEqual(['30']);
  });

  it('runs Saturday and Sunday services on weekends', () => {
    expect(on('2026-12-05')).toContain('3');
    expect(on('2026-12-06')).toContain('4');
    expect(on('2026-12-05')).not.toContain('2');
  });

  it("runs nothing outside the calendar's date range", () => {
    expect(on('2026-11-27')).toEqual([]);
    expect(on('2027-02-08')).toEqual([]);
  });
});

describe('servicesOn (rules)', () => {
  const weekdays: CalendarRule = {
    serviceId: 'W',
    days: [true, true, true, true, true, false, false],
    start: date('2026-12-01'),
    end: date('2026-12-31'),
  };

  it('includes both ends of the date range', () => {
    expect(servicesOn(date('2026-12-01'), [weekdays], []).has('W')).toBe(true); // Tuesday
    expect(servicesOn(date('2026-12-31'), [weekdays], []).has('W')).toBe(true); // Thursday
  });

  it('maps Monday to the first column and Sunday to the last', () => {
    const sundayOnly: CalendarRule = {
      ...weekdays,
      serviceId: 'S',
      days: [false, false, false, false, false, false, true],
    };
    expect(servicesOn(date('2026-12-06'), [sundayOnly], []).has('S')).toBe(true);
    expect(servicesOn(date('2026-12-07'), [sundayOnly], []).has('S')).toBe(false);
  });

  it('adds a service by exception even with no calendar rule', () => {
    expect([
      ...servicesOn(
        date('2026-12-26'),
        [],
        [{ serviceId: 'X', date: date('2026-12-26'), type: 1 }],
      ),
    ]).toEqual(['X']);
  });

  it('ignores an exception on another date', () => {
    expect(
      servicesOn(
        date('2026-12-02'),
        [weekdays],
        [{ serviceId: 'W', date: date('2026-12-03'), type: 2 }],
      ).has('W'),
    ).toBe(true);
  });
});

describe('versionFor', () => {
  const v = (id: number, start: string, end: string, loaded: string) => ({
    id,
    start: date(start),
    end: date(end),
    loadedAt: Temporal.Instant.from(loaded),
  });
  // LTC publishes the next schedule weeks before it starts (DECISIONS.md 2026-11-21).
  const current = v(1, '2026-09-01', '2026-11-28', '2026-09-01T07:30:00Z');
  const next = v(2, '2026-11-29', '2027-02-06', '2026-11-12T08:30:00Z');

  it('keeps the schedule in force today even after a newer one is loaded', () => {
    expect(versionFor([current, next], date('2026-11-25'))?.id).toBe(1);
  });

  it("switches on the new schedule's first day, inclusive of both ends", () => {
    expect(versionFor([current, next], date('2026-11-28'))?.id).toBe(1);
    expect(versionFor([current, next], date('2026-11-29'))?.id).toBe(2);
    expect(versionFor([current, next], date('2027-02-06'))?.id).toBe(2);
  });

  it('prefers the most recently loaded version when two cover the same date', () => {
    const corrected = v(3, '2026-11-29', '2027-02-06', '2026-11-20T08:30:00Z');
    expect(versionFor([next, corrected], date('2026-12-01'))?.id).toBe(3);
    expect(versionFor([corrected, next], date('2026-12-01'))?.id).toBe(3);
  });

  it('returns null when nothing covers the date', () => {
    expect(versionFor([current, next], date('2027-02-07'))).toBeNull();
    expect(versionFor([], date('2026-12-01'))).toBeNull();
  });
});
