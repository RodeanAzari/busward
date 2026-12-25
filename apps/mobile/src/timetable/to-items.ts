import type { Building } from '@busward/campus/buildings';
import type { AcademicCalendar, Term } from '@busward/campus/calendar';
import { MAX_SCHEDULE_ITEMS, type ScheduleItem, type ScheduleItemInput } from '@busward/shared';
import { defaultDateRange } from '../class-entry/dates';
import type { ImportedClass, Session, SkippedClass, TimetableResult } from './draft-my-schedule';

// Turns the classes read from a saved Draft My Schedule page into the rows of the import preview
// (CLAUDE.md §6): one row per meeting, ready to become a ScheduleItemInput once the student
// confirms it. Nothing is guessed silently: a problem is a flag the preview shows in words.

/** Why a row needs the student's attention. */
export type RowFlag =
  /** The page gave no location for this meeting. */
  | 'building_missing'
  /** The page's code is not in data/campus/buildings.json (as a code or an alias). */
  | 'building_unknown'
  /** The page did not say which term, or the calendar has no such term. */
  | 'term_unknown';

/** Preview heading a row sits under. */
export type TermGroup = Session | 'unknown';

export interface PreviewRow {
  /** Stable within one import. */
  readonly key: string;
  readonly label: string;
  /** ISO weekdays, ascending. */
  readonly weekdays: readonly number[];
  readonly startSecs: number;
  readonly endSecs: number;
  /** The building's code in buildings.json; null until resolved or picked. */
  readonly buildingCode: string | null;
  /** The code as printed on the page ("BGSB"), null when it gave none. */
  readonly printedBuilding: string | null;
  readonly room: string | null;
  readonly group: TermGroup;
  /** YYYY-MM-DD, the term's first and last day of classes. */
  readonly firstDate: string;
  readonly lastDate: string;
  readonly flags: readonly RowFlag[];
  /** The term's last day of classes is before today. */
  readonly ended: boolean;
  /** Saved when the student taps Save. */
  readonly include: boolean;
}

export interface ImportPreview {
  readonly rows: readonly PreviewRow[];
  readonly skipped: readonly SkippedClass[];
  /** Classes left out because the same class is already saved. */
  readonly alreadySaved: number;
  /** Names of the page's terms in the calendar ("Fall 2026"), null when not found. */
  readonly terms: { readonly fall: string | null; readonly winter: string | null };
}

export interface PreviewContext {
  readonly buildings: readonly Building[];
  readonly calendar: AcademicCalendar;
  /** Today in America/Toronto, YYYY-MM-DD. */
  readonly today: string;
  /** The student's saved classes, to leave out ones already there. */
  readonly existing: readonly Pick<
    ScheduleItem,
    'label' | 'weekdays' | 'start_secs' | 'end_secs' | 'building_code'
  >[];
}

/** Longest label the server accepts (ScheduleItemInput). */
export const MAX_LABEL = 40;

/** "ECE 2240A LAB", cut to MAX_LABEL characters. */
export function classLabel(c: Pick<ImportedClass, 'subject' | 'number' | 'component'>): string {
  const full = [c.subject, c.number, c.component]
    .map((p) => p.trim())
    .filter((p) => p !== '')
    .join(' ');
  return full.slice(0, MAX_LABEL).trim();
}

/** The building a printed code or alias names, compared without case. */
export function resolveBuilding(
  code: string,
  buildings: readonly Building[],
): Building | undefined {
  const key = code.trim().toUpperCase();
  if (key === '') return undefined;
  return buildings.find(
    (b) => b.code.toUpperCase() === key || b.aliases.some((a) => a.toUpperCase() === key),
  );
}

interface Terms {
  fall: Term | undefined;
  winter: Term | undefined;
}

/** The fall and winter terms of the year whose fall term starts in `academicYear`. */
function termsOf(calendar: AcademicCalendar, academicYear: number | null): Terms {
  if (academicYear === null) return { fall: undefined, winter: undefined };
  const year = calendar.years.find((y) =>
    y.terms.some((t) => t.kind === 'fall' && t.classes.start.year === academicYear),
  );
  return {
    fall: year?.terms.find((t) => t.kind === 'fall'),
    winter: year?.terms.find((t) => t.kind === 'winter'),
  };
}

function datesFor(
  session: Session | null,
  terms: Terms,
): { firstDate: string; lastDate: string } | null {
  const first = session === 'winter' ? terms.winter : terms.fall;
  const last = session === 'fall' ? terms.fall : terms.winter;
  if (session === null || first === undefined || last === undefined) return null;
  return { firstDate: first.classes.start.toString(), lastDate: last.classes.end.toString() };
}

interface Comparable {
  label: string;
  weekdays: readonly number[];
  startSecs: number;
  endSecs: number;
  building: string | null;
}

/**
 * Same class: label, days, times and building, without case. A row with no building yet matches
 * on the rest, so a lab the student gave a building last time is not offered again.
 */
function sameClass(row: Comparable, other: Comparable): boolean {
  const days = (d: readonly number[]) => [...d].sort((a, b) => a - b).join(',');
  return (
    row.label.toUpperCase() === other.label.toUpperCase() &&
    days(row.weekdays) === days(other.weekdays) &&
    row.startSecs === other.startSecs &&
    row.endSecs === other.endSecs &&
    (row.building === null || row.building.toUpperCase() === other.building?.toUpperCase())
  );
}

/** The preview for a page that was read. */
export function toPreview(
  page: Pick<Extract<TimetableResult, { ok: true }>, 'academicYear' | 'classes' | 'skipped'>,
  ctx: PreviewContext,
): ImportPreview {
  const terms = termsOf(ctx.calendar, page.academicYear);
  const existing: Comparable[] = ctx.existing.map((e) => ({
    label: e.label,
    weekdays: e.weekdays,
    startSecs: e.start_secs,
    endSecs: e.end_secs,
    building: e.building_code,
  }));
  const rows: PreviewRow[] = [];
  let alreadySaved = 0;

  for (const c of page.classes) {
    const label = classLabel(c);
    const building = c.building === null ? undefined : resolveBuilding(c.building, ctx.buildings);
    const candidate: Comparable = {
      label,
      weekdays: c.weekdays,
      startSecs: c.startSecs,
      endSecs: c.endSecs,
      building: building?.code ?? null,
    };
    if (existing.some((e) => sameClass(candidate, e))) {
      alreadySaved += 1;
      continue;
    }
    if (rows.some((r) => sameClass(candidate, { ...r, building: r.buildingCode }))) continue;

    const flags: RowFlag[] = [];
    if (c.building === null) flags.push('building_missing');
    else if (building === undefined) flags.push('building_unknown');
    const dates = datesFor(c.session, terms);
    if (dates === null) flags.push('term_unknown');
    // A row with no known term shows the dates a class typed by hand would get, and starts
    // left out, so it is saved only if the student chooses to.
    const range = dates ?? defaultDateRange(ctx.today, ctx.calendar);
    const ended = range.lastDate < ctx.today;

    rows.push({
      key: String(rows.length),
      label,
      weekdays: [...c.weekdays].sort((a, b) => a - b),
      startSecs: c.startSecs,
      endSecs: c.endSecs,
      buildingCode: building?.code ?? null,
      printedBuilding: c.building,
      room: c.room,
      group: dates === null ? 'unknown' : (c.session ?? 'unknown'),
      ...range,
      flags,
      ended,
      include: dates !== null && !ended,
    });
  }

  return {
    rows,
    skipped: page.skipped,
    alreadySaved,
    terms: { fall: terms.fall?.name ?? null, winter: terms.winter?.name ?? null },
  };
}

/** The row with the building the student picked; the building flags no longer apply. */
export function withBuilding(row: PreviewRow, code: string): PreviewRow {
  return {
    ...row,
    buildingCode: code,
    flags: row.flags.filter((f) => f !== 'building_missing' && f !== 'building_unknown'),
  };
}

export function setIncluded(row: PreviewRow, include: boolean): PreviewRow {
  return { ...row, include };
}

/**
 * What stops Save: included rows still without a building, and how many included rows go over
 * the most classes the server holds (MAX_SCHEDULE_ITEMS, counting `savedCount` already saved).
 */
export function saveBlockers(
  rows: readonly PreviewRow[],
  savedCount: number,
): { needBuilding: number; overLimit: number } {
  const included = rows.filter((r) => r.include);
  return {
    needBuilding: included.filter((r) => r.buildingCode === null).length,
    overLimit: Math.max(0, savedCount + included.length - MAX_SCHEDULE_ITEMS),
  };
}

/** At least one row is included and nothing blocks saving. */
export function canSave(rows: readonly PreviewRow[], savedCount: number): boolean {
  const b = saveBlockers(rows, savedCount);
  return rows.some((r) => r.include) && b.needBuilding === 0 && b.overLimit === 0;
}

/** The request for an included row. Throws if it has no building (Save is disabled then). */
export function toRequest(row: PreviewRow): ScheduleItemInput {
  if (row.buildingCode === null) throw new Error('timetable row has no building');
  return {
    label: row.label,
    building_code: row.buildingCode,
    room: row.room,
    weekdays: [...row.weekdays],
    start_secs: row.startSecs,
    end_secs: row.endSecs,
    first_date: row.firstDate,
    last_date: row.lastDate,
    kind: 'class',
  };
}

const GROUP_ORDER: readonly TermGroup[] = ['fall', 'winter', 'both', 'unknown'];

/** Rows under their term headings, in term order, without empty headings. */
export function groupRows(rows: readonly PreviewRow[]): { group: TermGroup; rows: PreviewRow[] }[] {
  return GROUP_ORDER.map((group) => ({
    group,
    rows: rows.filter((r) => r.group === group),
  })).filter((g) => g.rows.length > 0);
}
