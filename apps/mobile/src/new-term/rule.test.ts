import { parseAcademicCalendar, type AcademicCalendar } from '@busward/campus/calendar';
import { ScheduleItem } from '@busward/shared';
import { describe, expect, it } from 'vitest';
import { academicCalendar } from '../campus/calendar';
import { hasTimetableFor, termToPrompt, termToRemind } from './rule';

// docs/SPEC.md §14 "Term boundaries": schedules change in January, May and September, so the app
// asks for the new timetable. Dates are the Registrar's (data/campus/academic-calendar.json):
// fall ends 2026-12-09, winter runs 2027-01-04 to 04-09, summer 2027-05-03 to 08-13.

const item = (first: string, last: string, kind: 'class' | 'exam' | 'custom' = 'class') =>
  ScheduleItem.parse({
    id: '7f3c1a52-1b7e-4d0e-9a51-0c8a7a3c9d01',
    label: 'CALC 1000',
    building_code: 'NS',
    weekdays: [1],
    start_secs: 34_200,
    end_secs: 37_800,
    first_date: first,
    last_date: last,
    kind,
  });
const FALL = item('2026-09-09', '2026-12-09');
const WINTER = item('2027-01-04', '2027-04-09');
const SUMMER = item('2027-05-03', '2027-06-11');

/** A Toronto wall-clock time as epoch ms, with the offset written out so DST is explicit. */
const at = (iso: string) => Date.parse(iso);

const prompt = (now: string, items: readonly ScheduleItem[] | undefined = [FALL]) => {
  const p = termToPrompt({ calendar: academicCalendar, items, now: at(now) });
  return p === null ? null : [p.term.id, p.started ? 'started' : 'ahead'];
};
const remind = (
  now: string,
  items: readonly ScheduleItem[] = [FALL],
  calendar: AcademicCalendar = academicCalendar,
) => {
  const r = termToRemind({ calendar, items, now: at(now) });
  return r === null ? null : [r.term.id, new Date(r.at).toISOString()];
};

/** A one-term calendar starting on `start`, for dates the real file does not have. */
const calendarFrom = (start: string, end: string) =>
  parseAcademicCalendar({
    note: '',
    campus_id: 'western',
    source_url: 'https://example.test/',
    checked_on: '2026-12-03',
    verified: false,
    academic_years: [
      {
        id: 'y',
        terms: [{ id: 't', kind: 'fall', name: 'T', classes_start: start, classes_end: end }],
        summer_sessions: [],
        no_class_days: [],
        exam_periods: [],
      },
    ],
  });

describe('termToPrompt: when Today asks', () => {
  it('asks from 14 days before the first class day to 14 days after, both included', () => {
    expect(prompt('2026-12-20T12:00:00-05:00')).toBeNull();
    expect(prompt('2026-12-21T12:00:00-05:00')).toEqual(['winter-2027', 'ahead']);
    expect(prompt('2027-01-18T12:00:00-05:00')).toEqual(['winter-2027', 'started']);
    expect(prompt('2027-01-19T12:00:00-05:00')).toBeNull();
  });

  it('counts days in Toronto, not UTC or the phone’s zone', () => {
    // 23:59 on Dec 20 in Toronto is already Dec 21 in UTC.
    expect(prompt('2026-12-20T23:59:00-05:00')).toBeNull();
    expect(prompt('2026-12-21T00:00:00-05:00')).toEqual(['winter-2027', 'ahead']);
    expect(prompt('2027-01-18T23:59:00-05:00')).toEqual(['winter-2027', 'started']);
    expect(prompt('2027-01-19T00:00:00-05:00')).toBeNull();
  });

  it('says "started" only once the first class day is over', () => {
    expect(prompt('2027-01-04T12:00:00-05:00')).toEqual(['winter-2027', 'ahead']);
    expect(prompt('2027-01-05T00:00:00-05:00')).toEqual(['winter-2027', 'started']);
  });

  it('stops asking as soon as one class is in the new term', () => {
    expect(prompt('2027-01-02T12:00:00-05:00', [FALL, WINTER])).toBeNull();
  });

  it('asks a student with no classes left at all', () => {
    expect(prompt('2027-01-02T12:00:00-05:00', [])).toEqual(['winter-2027', 'ahead']);
  });

  it('does not count an exam or a custom trip as having a timetable', () => {
    const exam = item('2027-01-10', '2027-01-10', 'exam');
    const custom = item('2027-01-04', '2027-04-09', 'custom');
    expect(prompt('2027-01-02T12:00:00-05:00', [FALL, exam, custom])).toEqual([
      'winter-2027',
      'ahead',
    ]);
  });

  it('asks nothing until the schedule has loaded', () => {
    // Called directly: passing undefined to the helper would use its default.
    const now = at('2027-01-02T12:00:00-05:00');
    expect(termToPrompt({ calendar: academicCalendar, items: undefined, now })).toBeNull();
  });

  it('asks nothing for a term the calendar does not list', () => {
    // The file ends with summer 2027, so September 2027 is unknown.
    expect(prompt('2027-09-07T12:00:00-04:00', [WINTER])).toBeNull();
  });

  it('works across a DST change inside the window', () => {
    // Clocks go forward 2027-03-14; the first class day is Mar 22, so the window opens Mar 8.
    const calendar = calendarFrom('2027-03-22', '2027-06-01');
    const ask = (now: string) => termToPrompt({ calendar, items: [], now: at(now) }) !== null;
    expect(ask('2027-03-07T23:59:00-05:00')).toBe(false);
    expect(ask('2027-03-08T00:00:00-05:00')).toBe(true);
    expect(ask('2027-04-05T23:59:00-04:00')).toBe(true);
    expect(ask('2027-04-06T00:00:00-04:00')).toBe(false);
  });
});

describe('hasTimetableFor: a class covering any date of the term', () => {
  const winter = academicCalendar.terms.find((t) => t.id === 'winter-2027');
  if (winter === undefined) throw new Error('winter-2027 is missing from the calendar');

  it.each([
    ['ends the day before the term', '2026-09-09', '2027-01-03', false],
    ['ends on its first day', '2026-09-09', '2027-01-04', true],
    ['starts on its last day', '2027-04-09', '2027-04-30', true],
    ['starts the day after it', '2027-04-10', '2027-04-30', false],
    ['runs across all of it', '2026-09-09', '2027-04-30', true],
    ['sits inside it', '2027-02-01', '2027-02-05', true],
  ])('a class that %s', (_, first, last, expected) => {
    expect(hasTimetableFor(winter, [item(first, last)])).toBe(expected);
  });
});

describe('termToRemind: the one notification', () => {
  it('is two days before the first class day at 11:00 Toronto', () => {
    expect(remind('2026-12-15T12:00:00-05:00')).toEqual([
      'winter-2027',
      '2027-01-02T16:00:00.000Z', // 11:00 EST
    ]);
    // Summer starts in daylight time: 11:00 EDT is 15:00Z.
    expect(remind('2027-02-01T12:00:00-05:00', [WINTER])).toEqual([
      'summer-2027',
      '2027-05-01T15:00:00.000Z',
    ]);
  });

  it('is 11:00 on the clock on the days the clocks change', () => {
    const forward = calendarFrom('2027-03-16', '2027-06-01'); // reminder Mar 14, 11:00 EDT
    expect(remind('2027-03-01T12:00:00-05:00', [], forward)?.[1]).toBe('2027-03-14T15:00:00.000Z');
    const back = calendarFrom('2027-11-09', '2027-12-08'); // reminder Nov 7, 11:00 EST
    expect(remind('2027-10-20T12:00:00-04:00', [], back)?.[1]).toBe('2027-11-07T16:00:00.000Z');
  });

  it('is never in the past: at or after its time, the next term’s is used', () => {
    expect(remind('2027-01-02T10:59:59-05:00')?.[0]).toBe('winter-2027');
    expect(remind('2027-01-02T11:00:00-05:00')?.[0]).toBe('summer-2027');
  });

  it('passes over a term the student has, so the one after it is not forgotten', () => {
    // Imported in December and never opened again until May (zero-touch).
    expect(remind('2026-12-30T12:00:00-05:00', [FALL, WINTER])?.[0]).toBe('summer-2027');
  });

  it('is none when the student has every term ahead, or the calendar lists no more', () => {
    expect(remind('2026-12-30T12:00:00-05:00', [WINTER, SUMMER])).toBeNull();
    expect(remind('2027-05-01T11:00:00-04:00', [WINTER])).toBeNull();
  });

  it('an exam in the new term does not cancel it', () => {
    expect(remind('2026-12-30T12:00:00-05:00', [item('2027-01-10', '2027-01-10', 'exam')])).toEqual(
      ['winter-2027', '2027-01-02T16:00:00.000Z'],
    );
  });
});
