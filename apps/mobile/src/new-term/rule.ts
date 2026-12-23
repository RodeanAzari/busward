import type { AcademicCalendar, Term } from '@bustle/campus/calendar';
import { localTimeToInstant, transitDate, type ScheduleItem } from '@bustle/shared';

// When to ask for the next term's timetable (docs/SPEC.md §14 "Term boundaries: prompt users to
// re-import"). A student's classes end with their term, so without a new timetable the alerts
// stop without a word. Pure rules; the card is NewTermCard.tsx, the reminder reminder.ts.
// Dates are America/Toronto calendar dates, whatever zone the phone is in (§4.2).

/** Today asks from this many days before the term's first class day… */
export const PROMPT_DAYS_BEFORE = 14;
/** …until this many days after it, both days included. */
export const PROMPT_DAYS_AFTER = 14;

/** The one notification: this many days before the first class day, at this Toronto time. */
export const REMIND_DAYS_BEFORE = 2;
export const REMIND_AT_SECS = 11 * 3600;

type Item = Pick<ScheduleItem, 'kind' | 'first_date' | 'last_date'>;

const cmp = (a: Temporal.PlainDate, b: Temporal.PlainDate) => Temporal.PlainDate.compare(a, b);

/** Whether a class's dates reach into the term. An exam or custom trip is not a timetable. */
export function hasTimetableFor(term: Term, items: readonly Item[]): boolean {
  return items.some(
    (i) =>
      i.kind === 'class' &&
      cmp(Temporal.PlainDate.from(i.first_date), term.classes.end) <= 0 &&
      cmp(Temporal.PlainDate.from(i.last_date), term.classes.start) >= 0,
  );
}

export interface TermPrompt {
  term: Term;
  /** Its first class day is before today. */
  started: boolean;
}

/**
 * The term Today asks a timetable for, or null: outside the window, when the student already has
 * a class in that term, or when the calendar does not list one. `items` is undefined until the
 * schedule has loaded; nothing is claimed about it before that.
 */
export function termToPrompt(input: {
  calendar: AcademicCalendar;
  items: readonly Item[] | undefined;
  now: number;
}): TermPrompt | null {
  if (input.items === undefined) return null;
  const today = transitDate(Temporal.Instant.fromEpochMilliseconds(input.now));
  const term = input.calendar.terms.find(
    (t) =>
      cmp(today, t.classes.start.subtract({ days: PROMPT_DAYS_BEFORE })) >= 0 &&
      cmp(today, t.classes.start.add({ days: PROMPT_DAYS_AFTER })) <= 0,
  );
  if (term === undefined || hasTimetableFor(term, input.items)) return null;
  return { term, started: cmp(today, term.classes.start) > 0 };
}

export interface TermReminder {
  term: Term;
  /** When the phone shows it, epoch milliseconds; always after `now`. */
  at: number;
}

/**
 * The one reminder to keep scheduled, or null for none: the first term the student has no class
 * in whose reminder time is still ahead. A term they already have is passed over rather than
 * ending the search, because a student who imports a timetable may not open the app again until
 * the term after it (zero-touch), and that is the one they need reminding of.
 */
export function termToRemind(input: {
  calendar: AcademicCalendar;
  items: readonly Item[];
  now: number;
}): TermReminder | null {
  for (const term of input.calendar.terms) {
    const day = term.classes.start.subtract({ days: REMIND_DAYS_BEFORE });
    const at = localTimeToInstant(day, REMIND_AT_SECS).epochMilliseconds;
    if (at > input.now && !hasTimetableFor(term, input.items)) return { term, at };
  }
  return null;
}
