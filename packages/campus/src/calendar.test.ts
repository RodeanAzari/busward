import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseAcademicCalendar, termFor } from './calendar.ts';
import { loadAcademicCalendar } from './load-calendar.ts';

const d = (s: string) => Temporal.PlainDate.from(s);
const raw = () =>
  JSON.parse(
    readFileSync(new URL('../../../data/campus/academic-calendar.json', import.meta.url), 'utf8'),
  ) as { academic_years: { terms: Record<string, unknown>[]; summer_sessions: unknown[] }[] };

describe('academic calendar file', () => {
  const cal = loadAcademicCalendar();

  it('is for Western and records where it came from', () => {
    expect(cal.campusId).toBe('western');
    expect(cal.sourceUrl).toMatch(/^https:\/\/www\.westerncalendar\.uwo\.ca\//);
  });

  it('has the published 2026-27 undergraduate class dates', () => {
    // Spot checks against the Registrar's page read on 2026-12-03, so an edit to the file
    // that changes a published date fails here.
    const fall = cal.terms.find((t) => t.id === 'fall-2026');
    const winter = cal.terms.find((t) => t.id === 'winter-2027');
    expect(fall?.classes.start.toString()).toBe('2026-09-09');
    expect(fall?.classes.end.toString()).toBe('2026-12-09');
    expect(fall?.readingWeek?.start.toString()).toBe('2026-10-10');
    expect(winter?.classes.start.toString()).toBe('2027-01-04');
    expect(winter?.classes.end.toString()).toBe('2027-04-09');
    expect(winter?.readingWeek?.end.toString()).toBe('2027-02-21');
  });

  it('terms run in date order, do not overlap, and fall in the founder-stated months', () => {
    for (const [i, t] of cal.terms.entries()) {
      expect(Temporal.PlainDate.compare(t.classes.start, t.classes.end)).toBeLessThan(0);
      const next = cal.terms[i + 1];
      if (next)
        expect(Temporal.PlainDate.compare(t.classes.end, next.classes.start)).toBeLessThan(0);
      // Founder: Fall runs September to December, Winter January to April.
      if (t.kind === 'fall') expect([t.classes.start.month, t.classes.end.month]).toEqual([9, 12]);
      if (t.kind === 'winter') expect([t.classes.start.month, t.classes.end.month]).toEqual([1, 4]);
    }
  });

  it('every reading week sits inside its term and starts on a Saturday', () => {
    const withBreak = cal.terms.filter((t) => t.readingWeek);
    expect(withBreak.map((t) => t.kind)).toEqual(['fall', 'winter']);
    for (const t of withBreak) {
      const rw = t.readingWeek;
      if (!rw) continue;
      expect(Temporal.PlainDate.compare(rw.start, t.classes.start)).toBeGreaterThan(0);
      expect(Temporal.PlainDate.compare(rw.end, t.classes.end)).toBeLessThan(0);
      expect(rw.start.dayOfWeek).toBe(6);
      expect(rw.start.until(rw.end).days).toBe(8);
    }
  });

  it('exam periods fall outside class time of the fall and winter terms', () => {
    for (const y of cal.years) {
      for (const e of y.examPeriods) {
        for (const t of y.terms.filter((x) => x.kind !== 'summer')) {
          const overlaps =
            Temporal.PlainDate.compare(e.start, t.classes.end) <= 0 &&
            Temporal.PlainDate.compare(e.end, t.classes.start) >= 0;
          expect(overlaps, `${e.name} overlaps ${t.id}`).toBe(false);
        }
      }
    }
  });

  it('named holidays land on the right weekday', () => {
    const day = (name: string) =>
      cal.years.flatMap((y) => y.noClassDays).find((h) => h.name === name)?.start.dayOfWeek;
    expect(day('Labour Day')).toBe(1);
    expect(day('Family Day')).toBe(1);
    expect(day('Good Friday')).toBe(5);
    expect(day('Victoria Day')).toBe(1);
  });
});

describe('termFor', () => {
  const cal = loadAcademicCalendar();
  const id = (s: string) => termFor(cal, d(s))?.id;

  it('returns the term containing the date, boundaries included', () => {
    expect(id('2026-09-09')).toBe('fall-2026');
    expect(id('2026-10-14')).toBe('fall-2026'); // reading week is still inside the term
    expect(id('2026-12-09')).toBe('fall-2026');
    expect(id('2027-01-04')).toBe('winter-2027');
    expect(id('2027-04-09')).toBe('winter-2027');
  });

  it('returns the next term between terms and during exams', () => {
    expect(id('2026-08-01')).toBe('fall-2026');
    expect(id('2026-12-10')).toBe('winter-2027');
    expect(id('2026-12-15')).toBe('winter-2027');
    expect(id('2027-04-20')).toBe('summer-2027');
  });

  it('returns undefined after the last term', () => {
    expect(id('2027-08-14')).toBeUndefined();
  });
});

describe('parseAcademicCalendar refuses inconsistent data', () => {
  it('a reading week outside its term', () => {
    const j = raw();
    const fall = j.academic_years[0]?.terms[0];
    if (!fall) throw new Error('fixture');
    fall.reading_week = { start: '2026-12-12', end: '2026-12-20' };
    expect(() => parseAcademicCalendar(j)).toThrow(/reading week is outside/);
  });

  it('overlapping or out-of-order terms', () => {
    const j = raw();
    const winter = j.academic_years[0]?.terms[1];
    if (!winter) throw new Error('fixture');
    winter.classes_start = '2026-12-01';
    expect(() => parseAcademicCalendar(j)).toThrow(/overlap or are out of order/);
    // Sharing a single day is still an overlap: termFor could not pick one term.
    winter.classes_start = '2026-12-09';
    expect(() => parseAcademicCalendar(j)).toThrow(/overlap or are out of order/);
  });

  it('a term that ends before it starts', () => {
    const j = raw();
    const fall = j.academic_years[0]?.terms[0];
    if (!fall) throw new Error('fixture');
    fall.classes_end = '2026-09-01';
    expect(() => parseAcademicCalendar(j)).toThrow(/ends before it starts/);
  });

  it('a summer session outside the summer term', () => {
    const j = raw();
    const y = j.academic_years[0];
    if (!y) throw new Error('fixture');
    y.summer_sessions.push({
      id: 'x',
      name: 'x',
      classes_start: '2027-04-01',
      classes_end: '2027-05-05',
    });
    expect(() => parseAcademicCalendar(j)).toThrow(/outside the summer term/);
  });

  it('an impossible date or an unknown field', () => {
    const bad = raw();
    const fall = bad.academic_years[0]?.terms[0];
    if (!fall) throw new Error('fixture');
    fall.classes_start = '2026-02-30';
    expect(() => parseAcademicCalendar(bad)).toThrow();
    const extra = raw();
    const t = extra.academic_years[0]?.terms[0];
    if (!t) throw new Error('fixture');
    t.surprise = true;
    expect(() => parseAcademicCalendar(extra)).toThrow();
  });
});
