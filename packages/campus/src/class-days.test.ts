import { describe, expect, it } from 'vitest';
import { calendarDay, keptOn, type CalendarDay } from './class-days.ts';
import { parseAcademicCalendar } from './calendar.ts';
import { loadAcademicCalendar } from './load-calendar.ts';

// Rules from CLAUDE.md §5.2 step 1 and Phase 1 checklist item 9: no alerts on holidays, in
// reading week or outside term dates. Classes do not run in exam periods, but exams do. Dates
// are the Registrar's 2026-27 sessional dates in data/campus/academic-calendar.json.

const d = (s: string) => Temporal.PlainDate.from(s);
const cal = loadAcademicCalendar();
const day = (s: string) => calendarDay(cal, d(s));
const kept = (s: string) => {
  const c = day(s);
  return { class: keptOn(c, 'class'), exam: keptOn(c, 'exam'), custom: keptOn(c, 'custom') };
};
const ALL = { class: true, exam: true, custom: true };
const NONE = { class: false, exam: false, custom: false };
const NOT_CLASS = { class: false, exam: true, custom: true };

describe('calendarDay (Western 2026-27)', () => {
  it('an ordinary term day has classes', () => {
    expect(day('2026-12-01')).toMatchObject({ status: 'classes', term: { id: 'fall-2026' } });
    expect(kept('2026-12-01')).toEqual(ALL);
  });

  it('a statutory holiday inside a term drops every item (Good Friday, Family Day)', () => {
    expect(day('2027-03-26')).toEqual({
      status: 'no_classes',
      reason: 'no_class_day',
      name: 'Good Friday',
    });
    expect(kept('2027-03-26')).toEqual(NONE);
    expect(kept('2027-03-25')).toEqual(ALL); // the Thursday before
    expect(kept('2027-03-29')).toEqual(ALL); // Easter Monday is not listed: classes run
    // Family Day also falls in reading week; the holiday's name wins.
    expect(day('2027-02-15')).toMatchObject({ reason: 'no_class_day', name: 'Family Day' });
  });

  it('a no-class day before term, and the study day after the last class', () => {
    expect(day('2026-09-07')).toMatchObject({ reason: 'no_class_day', name: 'Labour Day' });
    expect(day('2026-12-10')).toMatchObject({ reason: 'no_class_day', name: 'Study Day' });
    expect(kept('2026-12-10')).toEqual(NONE);
  });

  it('reading week: first and last day dropped, the days either side are term days', () => {
    expect(kept('2027-02-12')).toEqual(ALL);
    expect(day('2027-02-13')).toEqual({
      status: 'no_classes',
      reason: 'reading_week',
      name: 'Winter 2027 reading week',
    });
    expect(kept('2027-02-13')).toEqual(NONE);
    expect(day('2027-02-21')).toMatchObject({ reason: 'reading_week' });
    expect(kept('2027-02-21')).toEqual(NONE);
    expect(day('2027-02-22')).toMatchObject({ status: 'classes', term: { id: 'winter-2027' } });
    // Fall: Thanksgiving (Oct 10–12) overlaps the start; the rest of the week is reading week.
    expect(day('2026-10-13')).toMatchObject({ reason: 'reading_week' });
    expect(day('2026-10-18')).toMatchObject({ reason: 'reading_week' });
    expect(kept('2026-10-19')).toEqual(ALL);
  });

  it('term edges: the day before classes start is not a term day; the last class day is', () => {
    expect(day('2026-09-08')).toEqual({
      status: 'no_classes',
      reason: 'between_terms',
      name: 'Between terms',
    });
    expect(kept('2026-09-08')).toEqual(NONE);
    expect(kept('2026-09-09')).toEqual(ALL);
    expect(day('2027-01-03')).toMatchObject({ reason: 'between_terms' });
    expect(kept('2027-01-04')).toEqual(ALL);
    expect(kept('2026-12-09')).toEqual(ALL); // last day of fall classes
    expect(kept('2027-04-09')).toEqual(ALL); // last day of winter classes
    expect(day('2027-04-10')).toMatchObject({ reason: 'no_class_day', name: 'Study Days' });
  });

  it('exam period: classes dropped, exams and custom trips kept, on its first and last day', () => {
    for (const s of ['2026-12-11', '2026-12-15', '2026-12-22']) {
      expect(day(s)).toEqual({
        status: 'no_classes',
        reason: 'exam_period',
        name: 'Mid-year examination period',
      });
      expect(kept(s)).toEqual(NOT_CLASS);
    }
    expect(day('2026-12-23')).toMatchObject({ reason: 'between_terms' });
    expect(kept('2026-12-23')).toEqual(NONE);
    expect(kept('2027-04-30')).toEqual(NOT_CLASS);
    expect(kept('2027-05-01')).toEqual(NONE);
  });

  it('summer exam days inside the summer span leave the other sessions’ classes running', () => {
    // Intersession exams Jun 21–22 while Summer Evening classes run to Jul 23.
    expect(day('2027-06-21')).toMatchObject({ status: 'classes', term: { id: 'summer-2027' } });
    expect(kept('2027-06-21')).toEqual(ALL);
    expect(kept('2027-08-17')).toEqual(NOT_CLASS); // Summer Day exams, after Aug 13
  });

  it('Christmas is between terms (closures are not listed separately)', () => {
    expect(day('2026-12-25')).toMatchObject({ reason: 'between_terms' });
  });

  it('a date outside every listed year is not covered, and nothing is dropped', () => {
    // Plan on the items' own dates rather than silently stop alerting when the file is stale.
    expect(day('2027-08-18')).toEqual({ status: 'not_covered' });
    expect(day('2027-09-08')).toEqual({ status: 'not_covered' });
    expect(day('2026-09-06')).toEqual({ status: 'not_covered' });
    expect(kept('2027-09-08')).toEqual(ALL);
    // The covered span runs from the first listed date to the last.
    expect(day('2026-09-07').status).toBe('no_classes');
    expect(day('2027-08-17').status).toBe('no_classes');
  });
});

describe('calendarDay precedence (minimal calendar)', () => {
  // A no-class day inside an exam period (not in the real file) closes the university.
  const mini = parseAcademicCalendar({
    note: 'test',
    campus_id: 'test',
    source_url: 'https://example.org/',
    checked_on: '2026-01-01',
    verified: false,
    academic_years: [
      {
        id: 'y',
        terms: [
          {
            id: 't',
            kind: 'winter',
            name: 'T',
            classes_start: '2027-01-04',
            classes_end: '2027-04-09',
          },
        ],
        summer_sessions: [],
        no_class_days: [{ start: '2027-04-16', end: '2027-04-16', name: 'Holiday' }],
        exam_periods: [{ start: '2027-04-12', end: '2027-04-30', name: 'Exams' }],
      },
    ],
  });

  it('a holiday during exams drops exams too', () => {
    const c: CalendarDay = calendarDay(mini, d('2027-04-16'));
    expect(c).toMatchObject({ reason: 'no_class_day', name: 'Holiday' });
    expect(keptOn(c, 'exam')).toBe(false);
    expect(keptOn(calendarDay(mini, d('2027-04-15')), 'exam')).toBe(true);
  });

  it('a term without a reading week has none', () => {
    expect(calendarDay(mini, d('2027-02-15')).status).toBe('classes');
  });
});
