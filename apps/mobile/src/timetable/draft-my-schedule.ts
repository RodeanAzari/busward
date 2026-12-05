import { allTables, pageText, readTables, type HtmlCell, type HtmlTable } from './html-tables';

// Reads the timetable page a student saves from Draft My Schedule ("My Current Schedule",
// CLAUDE.md §6; founder decision 2026-12-04: the saved page is the main import because it has
// buildings, rooms and am/pm). Built against the real sample in
// data/fixtures/timetables/draft-my-schedule-current-2026.htm.
//
// The page has a weekly grid per session ("Fall Session", "Winter Session") and a class list
// table with one row per section: subject, status, course number, component, section, …,
// "Days/Times/Location" (a nested table, one row per meeting: "M W F", "8:30 AM - 9:30 AM",
// "NCB-101") and "Delivery Type". The class list is the source of every field; the grids are
// read only to learn which session each section meets in.
//
// Nothing is guessed: a meeting whose days or times cannot be read is reported as skipped, and
// a missing or unreadable location is left null for the student to pick in the preview.
//
// The same page printed to PDF is read by pdf/timetable-pdf.ts, which rebuilds the class list
// as SectionRow values and shares everything from classesOfRows on.

export type Session = 'fall' | 'winter' | 'both';

export interface ImportedClass {
  /** "ECE" */ readonly subject: string;
  /** "2240A" (the letter is Western's term suffix) */ readonly number: string;
  /** "LEC", "LAB", "TUT" … */ readonly component: string;
  /** "005" */ readonly section: string;
  /** "ENROLLED" or whatever the page says, upper case. */ readonly status: string;
  /** ISO weekdays, 1 = Monday, ascending. */ readonly weekdays: readonly number[];
  /** Local seconds of day. */ readonly startSecs: number;
  readonly endSecs: number;
  /** As printed before the first "-" in the location ("BGSB"); null when the page gives none. */
  readonly building: string | null;
  readonly room: string | null;
  /** Which session grid shows this section; null when neither does. */
  readonly session: Session | null;
}

export type SkipReason = 'online' | 'no_meeting_time' | 'unreadable';

export interface SkippedClass {
  readonly subject: string;
  readonly number: string;
  readonly component: string;
  readonly section: string;
  readonly reason: SkipReason;
}

export type TimetableResult =
  | {
      readonly ok: true;
      /** The year the Fall/Winter session starts ("Fall/Winter 2026" → 2026); null if absent. */
      readonly academicYear: number | null;
      readonly classes: readonly ImportedClass[];
      readonly skipped: readonly SkippedClass[];
    }
  | { readonly ok: false; readonly reason: 'not_a_timetable' };

const HEADERS = {
  subject: 'subject',
  status: 'status',
  number: 'course number',
  component: 'component',
  section: 'section',
  meetings: 'days/times/location',
  delivery: 'delivery type',
} as const;
type Column = keyof typeof HEADERS;

const DAYS: Record<string, number> = { M: 1, TU: 2, W: 3, TH: 4, F: 5, SA: 6, SU: 7 };

const TIME_RANGE = /^(\d{1,2}):(\d{2})\s*([AP])\.?M\.?\s*-\s*(\d{1,2}):(\d{2})\s*([AP])\.?M\.?$/i;

/** "3:30 PM" parts to seconds of day; null when out of range. */
function clockSecs(hour: number, minute: number, half: string): number | null {
  if (hour < 1 || hour > 12 || minute > 59) return null;
  return (hour % 12) * 3600 + minute * 60 + (half.toUpperCase() === 'P' ? 12 * 3600 : 0);
}

/** "8:30 AM - 9:30 AM" → [start, end] seconds of day; null when not that shape. */
export function parseTimeRange(text: string): readonly [number, number] | null {
  const m = TIME_RANGE.exec(text.trim());
  if (m === null) return null;
  const start = clockSecs(Number(m[1]), Number(m[2]), m[3] ?? '');
  const end = clockSecs(Number(m[4]), Number(m[5]), m[6] ?? '');
  if (start === null || end === null) return null;
  // "11:00 PM - 12:00 AM" ends at midnight at the end of the day.
  const endSecs = end === 0 ? 24 * 3600 : end;
  return endSecs > start ? [start, endSecs] : null;
}

/** "M W F" or "Tu Th" → ISO weekdays; null if any token is not a day or there are none. */
export function parseDays(text: string): readonly number[] | null {
  const tokens = text
    .trim()
    .split(/\s+/)
    .filter((t) => t !== '');
  if (tokens.length === 0) return null;
  const days = new Set<number>();
  for (const t of tokens) {
    const d = DAYS[t.toUpperCase()];
    if (d === undefined) return null;
    days.add(d);
  }
  return [...days].sort((a, b) => a - b);
}

/** "BGSB-0165" → building "BGSB", room "0165"; "" or anything unlike CODE-ROOM → nulls. */
export function parseLocation(text: string): { building: string | null; room: string | null } {
  const m = /^([A-Z0-9&]{1,8})-(\S{1,20})$/i.exec(text.trim());
  if (m === null) return { building: null, room: null };
  return { building: (m[1] ?? '').toUpperCase(), room: m[2] ?? null };
}

function columnsOf(header: readonly HtmlCell[]): Record<Column, number> | null {
  const names = header.map((c) => c.text.toLowerCase());
  const out: Partial<Record<Column, number>> = {};
  for (const [key, title] of Object.entries(HEADERS) as [Column, string][]) {
    const i = names.indexOf(title);
    if (i < 0) return null;
    out[key] = i;
  }
  return out as Record<Column, number>;
}

/** The class list: the table whose first row has every header this reader needs. */
function findClassList(tables: readonly HtmlTable[]) {
  for (const table of allTables(tables)) {
    const header = table.rows[0];
    if (header === undefined) continue;
    const columns = columnsOf(header);
    if (columns !== null) return { table, columns };
  }
  return null;
}

const sectionKey = (subject: string, number: string, component: string, section: string) =>
  `${subject} ${number} ${component} ${section}`.toUpperCase();

const SECTION = /\b([A-Z]{2,10}) (\d{4}[A-Z]?) ([A-Z]{3}) (\d{3})\b/g;

/**
 * Which session grid lists each section, from the page text between the session headings (in
 * reading order, ending at the class list).
 */
export function sessionsByGrid(text: string): Map<string, Session> {
  const out = new Map<string, Session>();
  const fall = text.indexOf('Fall Session');
  const winter = text.indexOf('Winter Session');
  const list = text.indexOf('Class List for');
  const end = list < 0 ? text.length : list;
  const spans: [Exclude<Session, 'both'>, number, number][] = [];
  if (fall >= 0) spans.push(['fall', fall, winter > fall ? winter : end]);
  if (winter >= 0) spans.push(['winter', winter, fall > winter ? fall : end]);
  for (const [session, from, to] of spans) {
    for (const m of text.slice(from, to).matchAll(SECTION)) {
      const key = sectionKey(m[1] ?? '', m[2] ?? '', m[3] ?? '', m[4] ?? '');
      const seen = out.get(key);
      out.set(key, seen === undefined || seen === session ? session : 'both');
    }
  }
  return out;
}

/** The year the Fall/Winter session starts, from "Class List for … Fall/Winter 2026". */
export function academicYearOf(text: string): number | null {
  const year = /Class List for\b.*?\bFall\/Winter (\d{4})\b/.exec(text);
  return year === null ? null : Number(year[1]);
}

/** One row of the class list as text: what both the web page and the PDF readers produce. */
export interface SectionRow {
  readonly subject: string;
  readonly number: string;
  readonly component: string;
  readonly section: string;
  readonly status: string;
  readonly delivery: string;
  /** One entry per meeting line: "M W F", "8:30 AM - 9:30 AM", "NCB-101". */
  readonly meetings: readonly SectionMeeting[];
}

export interface SectionMeeting {
  readonly days: string;
  readonly time: string;
  readonly place: string;
}

/**
 * Turn class-list rows into classes and skipped sections. `sessions` comes from
 * sessionsByGrid. A row without a subject and course number is not a class row and is ignored.
 */
export function classesOfRows(
  rows: readonly SectionRow[],
  sessions: ReadonlyMap<string, Session>,
): { classes: ImportedClass[]; skipped: SkippedClass[] } {
  const classes: ImportedClass[] = [];
  const skipped: SkippedClass[] = [];
  for (const row of rows) {
    const id = {
      subject: row.subject.toUpperCase(),
      number: row.number.toUpperCase(),
      component: row.component.toUpperCase(),
      section: row.section,
    };
    if (id.subject === '' || id.number === '') continue; // not a class row
    if (/online|distance/i.test(row.delivery)) {
      skipped.push({ ...id, reason: 'online' });
      continue;
    }
    if (row.meetings.length === 0) {
      skipped.push({ ...id, reason: 'no_meeting_time' });
      continue;
    }
    const session = sessions.get(sectionKey(id.subject, id.number, id.component, id.section));
    const status = row.status.split(' ')[0]?.toUpperCase() ?? '';
    const mine: ImportedClass[] = [];
    let unreadable = false;
    for (const meeting of row.meetings) {
      const days = parseDays(meeting.days);
      const times = parseTimeRange(meeting.time);
      if (days === null || times === null) {
        unreadable = true;
        continue;
      }
      const place = parseLocation(meeting.place);
      const same = mine.find(
        (c) =>
          c.startSecs === times[0] &&
          c.endSecs === times[1] &&
          c.building === place.building &&
          c.room === place.room,
      );
      if (same !== undefined) {
        // The same time and place on another line: one class meeting on more days.
        const merged = {
          ...same,
          weekdays: [...new Set([...same.weekdays, ...days])].sort((a, b) => a - b),
        };
        mine[mine.indexOf(same)] = merged;
        continue;
      }
      mine.push({
        ...id,
        status,
        weekdays: days,
        startSecs: times[0],
        endSecs: times[1],
        ...place,
        session: session ?? null,
      });
    }
    classes.push(...mine);
    if (unreadable) skipped.push({ ...id, reason: 'unreadable' });
  }
  return { classes, skipped };
}

/** Read a saved Draft My Schedule timetable page. */
export function parseDraftMySchedule(html: string): TimetableResult {
  const found = findClassList(readTables(html));
  if (found === null) return { ok: false, reason: 'not_a_timetable' };
  const { table, columns } = found;
  const text = pageText(html);
  const rows = table.rows.slice(1).map((row): SectionRow => {
    const at = (c: Column) => row[columns[c]]?.text ?? '';
    return {
      subject: at('subject'),
      number: at('number'),
      component: at('component'),
      section: at('section'),
      status: at('status'),
      delivery: at('delivery'),
      meetings: (row[columns.meetings]?.tables ?? [])
        .flatMap((t) => t.rows)
        .map((m) => ({ days: m[0]?.text ?? '', time: m[1]?.text ?? '', place: m[2]?.text ?? '' })),
    };
  });
  return {
    ok: true,
    academicYear: academicYearOf(text),
    ...classesOfRows(rows, sessionsByGrid(text)),
  };
}
