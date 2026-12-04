// Which schedule items the academic calendar allows on a date (CLAUDE.md §5.2 step 1, Phase 1
// checklist item 9: no alerts on holidays, in reading week or outside term dates).

import type { AcademicCalendar, DateRange, Term } from './calendar.ts';

export type CalendarDay =
  /** Classes run (inside a term's class dates, not a no-class day or reading week). */
  | { status: 'classes'; term: Term }
  | {
      status: 'no_classes';
      /** Checked in this order: the first that applies wins. */
      reason: 'no_class_day' | 'reading_week' | 'exam_period' | 'between_terms';
      name: string;
    }
  /** Before the first or after the last date the calendar lists: it says nothing. */
  | { status: 'not_covered' };

export type ItemKind = 'class' | 'exam' | 'custom';

const cmp = (a: Temporal.PlainDate, b: Temporal.PlainDate) => Temporal.PlainDate.compare(a, b);
const within = (d: Temporal.PlainDate, r: DateRange) => cmp(d, r.start) >= 0 && cmp(d, r.end) <= 0;

/** What the calendar says about `date` (an America/Toronto service date). */
export function calendarDay(calendar: AcademicCalendar, date: Temporal.PlainDate): CalendarDay {
  const ranges = calendar.years.flatMap((y) => [
    ...y.terms.map((t) => t.classes),
    ...y.noClassDays,
    ...y.examPeriods,
  ]);
  if (ranges.every((r) => cmp(date, r.start) < 0) || ranges.every((r) => cmp(date, r.end) > 0)) {
    return { status: 'not_covered' };
  }

  const noClass = calendar.years.flatMap((y) => y.noClassDays).find((r) => within(date, r));
  if (noClass) return { status: 'no_classes', reason: 'no_class_day', name: noClass.name };
  const term = calendar.terms.find((t) => within(date, t.classes));
  if (term?.readingWeek && within(date, term.readingWeek)) {
    return { status: 'no_classes', reason: 'reading_week', name: `${term.name} reading week` };
  }
  if (term) return { status: 'classes', term };
  const exams = calendar.years.flatMap((y) => y.examPeriods).find((r) => within(date, r));
  if (exams) return { status: 'no_classes', reason: 'exam_period', name: exams.name };
  return { status: 'no_classes', reason: 'between_terms', name: 'Between terms' };
}

/**
 * Whether an item of `kind` is planned on a day. Exam periods keep exams and custom trips;
 * every other no-class day drops all kinds. A day the calendar does not cover keeps everything
 * (the items' own dates still apply), so a stale file never silently stops alerts.
 */
export function keptOn(day: CalendarDay, kind: ItemKind): boolean {
  if (day.status !== 'no_classes') return true;
  return day.reason === 'exam_period' && kind !== 'class';
}
