import { describe, expect, it } from 'vitest';
import { serviceDayOrigin, serviceTimeToInstant, transitDate } from './time.ts';

const date = (s: string) => Temporal.PlainDate.from(s);
const local = (i: Temporal.Instant) => i.toZonedDateTimeISO('America/Toronto').toString();
const hms = (h: number, m = 0, s = 0) => h * 3600 + m * 60 + s;

// Expected values follow the GTFS reference: times are measured from "noon minus 12h".
describe('serviceDayOrigin', () => {
  it('is local midnight on an ordinary day', () => {
    expect(local(serviceDayOrigin(date('2026-11-25')))).toBe(
      '2026-11-25T00:00:00-05:00[America/Toronto]',
    );
  });

  it('is 01:00 on the day clocks fall back (2026-11-01)', () => {
    expect(local(serviceDayOrigin(date('2026-11-01')))).toBe(
      '2026-11-01T01:00:00-04:00[America/Toronto]',
    );
  });

  it('is 23:00 the evening before on the day clocks spring forward (2027-03-14)', () => {
    expect(local(serviceDayOrigin(date('2027-03-14')))).toBe(
      '2027-03-13T23:00:00-05:00[America/Toronto]',
    );
  });
});

describe('serviceTimeToInstant', () => {
  it('puts a morning time at that wall-clock time', () => {
    expect(local(serviceTimeToInstant(date('2026-11-25'), hms(8, 49)))).toBe(
      '2026-11-25T08:49:00-05:00[America/Toronto]',
    );
  });

  it('puts a past-midnight time (25:39) on the next calendar day', () => {
    expect(local(serviceTimeToInstant(date('2026-11-25'), hms(25, 39)))).toBe(
      '2026-11-26T01:39:00-05:00[America/Toronto]',
    );
  });

  it('keeps 08:49 at 08:49 on both DST change days', () => {
    expect(local(serviceTimeToInstant(date('2026-11-01'), hms(8, 49)))).toBe(
      '2026-11-01T08:49:00-05:00[America/Toronto]',
    );
    expect(local(serviceTimeToInstant(date('2027-03-14'), hms(8, 49)))).toBe(
      '2027-03-14T08:49:00-04:00[America/Toronto]',
    );
  });
});

describe('transitDate', () => {
  it('uses the Toronto date, not UTC (03:30Z is still the previous evening)', () => {
    expect(transitDate(Temporal.Instant.from('2026-11-26T03:30:00Z')).toString()).toBe(
      '2026-11-25',
    );
    expect(transitDate(Temporal.Instant.from('2026-11-26T05:00:00Z')).toString()).toBe(
      '2026-11-26',
    );
  });
});
