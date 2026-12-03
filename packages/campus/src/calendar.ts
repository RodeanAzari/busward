// Academic calendar (CLAUDE.md §4.5): terms, reading weeks, no-class days and exam periods,
// from the Registrar's published sessional dates in data/campus/academic-calendar.json.

import { readFileSync } from 'node:fs';
import { z } from 'zod';

const isoDate = z.iso.date().transform((s) => Temporal.PlainDate.from(s));
const range = z.strictObject({ start: isoDate, end: isoDate });
const namedRange = range.extend({ name: z.string().min(1) });

const CalendarFile = z.strictObject({
  note: z.string(),
  campus_id: z.string().min(1),
  source_url: z.url(),
  checked_on: isoDate,
  verified: z.boolean(),
  academic_years: z
    .array(
      z.strictObject({
        id: z.string().min(1),
        terms: z
          .array(
            z.strictObject({
              id: z.string().min(1),
              kind: z.enum(['fall', 'winter', 'summer']),
              name: z.string().min(1),
              classes_start: isoDate,
              classes_end: isoDate,
              reading_week: range.optional(),
              notes: z.string().optional(),
            }),
          )
          .min(1),
        summer_sessions: z.array(
          z.strictObject({
            id: z.string().min(1),
            name: z.string().min(1),
            classes_start: isoDate,
            classes_end: isoDate,
            notes: z.string().optional(),
          }),
        ),
        no_class_days: z.array(namedRange),
        exam_periods: z.array(namedRange),
        notes: z.string().optional(),
      }),
    )
    .min(1),
});

export interface DateRange {
  start: Temporal.PlainDate;
  end: Temporal.PlainDate;
}

export interface NamedDateRange extends DateRange {
  name: string;
}

export interface Term {
  id: string;
  kind: 'fall' | 'winter' | 'summer';
  name: string;
  /** First and last day of classes, inclusive. */
  classes: DateRange;
  readingWeek?: DateRange;
}

export interface AcademicYear {
  id: string;
  terms: Term[];
  summerSessions: { id: string; name: string; classes: DateRange }[];
  noClassDays: NamedDateRange[];
  examPeriods: NamedDateRange[];
}

export interface AcademicCalendar {
  campusId: string;
  sourceUrl: string;
  checkedOn: Temporal.PlainDate;
  years: AcademicYear[];
  /** Every term of every year, in date order. */
  terms: Term[];
}

const cmp = (a: Temporal.PlainDate, b: Temporal.PlainDate) => Temporal.PlainDate.compare(a, b);

function within(inner: DateRange, outer: DateRange): boolean {
  return cmp(inner.start, outer.start) >= 0 && cmp(inner.end, outer.end) <= 0;
}

function checkRange(r: DateRange, what: string): void {
  if (cmp(r.start, r.end) > 0) throw new Error(`academic calendar: ${what} ends before it starts`);
}

/** Parse the calendar file's contents. Throws if the shape or the dates are inconsistent. */
export function parseAcademicCalendar(json: unknown): AcademicCalendar {
  const data = CalendarFile.parse(json);
  const years: AcademicYear[] = data.academic_years.map((y) => ({
    id: y.id,
    terms: y.terms.map((t) => ({
      id: t.id,
      kind: t.kind,
      name: t.name,
      classes: { start: t.classes_start, end: t.classes_end },
      ...(t.reading_week ? { readingWeek: t.reading_week } : {}),
    })),
    summerSessions: y.summer_sessions.map((s) => ({
      id: s.id,
      name: s.name,
      classes: { start: s.classes_start, end: s.classes_end },
    })),
    noClassDays: y.no_class_days,
    examPeriods: y.exam_periods,
  }));

  const terms = years.flatMap((y) => y.terms);
  const ids = new Set<string>();
  for (const [i, t] of terms.entries()) {
    if (ids.has(t.id)) throw new Error(`academic calendar: duplicate term id ${t.id}`);
    ids.add(t.id);
    checkRange(t.classes, t.id);
    if (t.readingWeek) {
      checkRange(t.readingWeek, `${t.id} reading week`);
      if (!within(t.readingWeek, t.classes)) {
        throw new Error(`academic calendar: ${t.id} reading week is outside the term`);
      }
    }
    const prev = terms[i - 1];
    if (prev && cmp(prev.classes.end, t.classes.start) >= 0) {
      throw new Error(`academic calendar: ${prev.id} and ${t.id} overlap or are out of order`);
    }
  }
  for (const y of years) {
    for (const r of [...y.noClassDays, ...y.examPeriods]) checkRange(r, r.name);
    const summer = y.terms.find((t) => t.kind === 'summer');
    for (const s of y.summerSessions) {
      checkRange(s.classes, s.id);
      if (!summer || !within(s.classes, summer.classes)) {
        throw new Error(`academic calendar: summer session ${s.id} is outside the summer term`);
      }
    }
  }

  return {
    campusId: data.campus_id,
    sourceUrl: data.source_url,
    checkedOn: data.checked_on,
    years,
    terms,
  };
}

export function loadAcademicCalendar(
  url = new URL('../../../data/campus/academic-calendar.json', import.meta.url),
): AcademicCalendar {
  return parseAcademicCalendar(JSON.parse(readFileSync(url, 'utf8')));
}

/**
 * The term whose classes run on `date`, or else the next term to start after it (between terms,
 * or during exams). Undefined when `date` is after the last term in the calendar.
 */
export function termFor(calendar: AcademicCalendar, date: Temporal.PlainDate): Term | undefined {
  return calendar.terms.find((t) => cmp(date, t.classes.end) <= 0);
}
