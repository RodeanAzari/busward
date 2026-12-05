import { parseDays, type SectionMeeting, type SectionRow } from '../draft-my-schedule';
import type { Word } from './words';

// Rebuilding the class list table from the words of a printed My Current Schedule page.
//
// Columns come from the header row ("Subject", "Status", "Course Number", …), wherever it is on
// the page and however wide the page is: each header cell's left edge starts a column. Browsers
// sometimes indent a header past its column's content (in the Firefox sample, "Component" sits
// 10 pt right of "LEC"), so a column edge that cuts through body words is moved left to the
// start of those words. A header repeated on a later page is dropped and its edges used from
// there on.
//
// Rows start where the Subject column has a subject code with a course number beside it; every
// word below, up to the next such line, belongs to that row, across page breaks. In
// Days/Times/Location each meeting has its days and room on its first line and its time wrapped
// below ("3:30" / "PM" / "-" / "5:30" / "PM"), so meetings are found from the time ranges in
// the column's text, and each day and room is given to the meeting it sits beside.

const REQUIRED = {
  subject: 'subject',
  status: 'status',
  number: 'coursenumber',
  component: 'component',
  section: 'section',
  meetings: 'days/times/location',
  delivery: 'deliverytype',
} as const;
type Column = keyof typeof REQUIRED;

interface Header {
  /** Each header cell in order: its text, lower case without spaces, and its left edge. */
  readonly cells: readonly { readonly key: string; readonly left: number }[];
  /** Just below the header's last line: the table body is below this. */
  readonly bottom: number;
  readonly size: number;
}

const normal = (text: string) => text.toLowerCase().replace(/\s+/g, '');

/** Header cells on the lines starting at `subject`: words stacked or close together form one. */
function headerAt(words: readonly Word[], subject: Word): Header | null {
  const size = subject.size;
  // The header's lines: the Subject line and the lines right below it that have nothing in
  // the Subject column (the first class row does).
  let bottom = subject.v;
  const lines = [...new Set(words.filter((w) => w.v > subject.v).map((w) => w.v))].sort(
    (a, b) => a - b,
  );
  for (const v of lines) {
    if (v - bottom > 1.8 * size) break;
    const line = words.filter((w) => Math.abs(w.v - v) <= 0.3 * size);
    if (line.some((w) => w.x1 < subject.x2 && w.x2 > subject.x1 - size)) break;
    bottom = Math.max(bottom, v);
  }
  const inHeader = words
    .filter((w) => w.v >= subject.v - 0.3 * size && w.v <= bottom + 0.3 * size)
    .filter((w) => w.x1 >= subject.x1 - size)
    .sort((a, b) => a.x1 - b.x1);
  const cells: { words: Word[]; x1: number; x2: number }[] = [];
  for (const w of inHeader) {
    const cell = cells[cells.length - 1];
    if (cell !== undefined && w.x1 - cell.x2 < 0.5 * size) {
      cell.words.push(w);
      cell.x2 = Math.max(cell.x2, w.x2);
    } else {
      cells.push({ words: [w], x1: w.x1, x2: w.x2 });
    }
  }
  const named = cells.map((c) => ({
    key: normal(
      [...c.words]
        .sort((a, b) => a.v - b.v || a.x1 - b.x1)
        .map((w) => w.text)
        .join(''),
    ),
    left: c.x1,
  }));
  const keys = new Set(named.map((c) => c.key));
  if (!Object.values(REQUIRED).every((k) => keys.has(k))) return null;
  return { cells: named, bottom: bottom + 0.3 * size, size };
}

function findHeader(words: readonly Word[]): Header | null {
  for (const w of words) {
    if (w.text.toLowerCase() !== 'subject') continue;
    const header = headerAt(words, w);
    if (header !== null) return header;
  }
  return null;
}

/**
 * Column left edges for a header. An edge that falls inside body words is moved left to where
 * those words start, as long as it stays right of the previous column's edge.
 */
function edges(header: Header, body: readonly Word[]): number[] {
  const spans = body.map((w) => [w.x1, w.x2] as const).sort((a, b) => a[0] - b[0]);
  // Merge into covered intervals.
  const covered: [number, number][] = [];
  for (const [a, b] of spans) {
    const last = covered[covered.length - 1];
    if (last !== undefined && a < last[1]) last[1] = Math.max(last[1], b);
    else covered.push([a, b]);
  }
  const eps = 0.01 * header.size;
  return header.cells.map((cell, i) => {
    const prev = header.cells[i - 1];
    if (prev === undefined) return cell.left - header.size; // the first column takes a margin
    const hit = covered.find(([a, b]) => a + eps < cell.left && cell.left < b - eps);
    return hit !== undefined && hit[0] > prev.left + eps ? hit[0] - eps : cell.left - eps;
  });
}

const SUBJECT = /^[A-Z][A-Z&]{1,9}$/;
const COURSE = /^\d{4}[A-Z]?$/;
const DAY_WORD = (text: string) => !text.includes(' ') && parseDays(text) !== null;
const PLACE_WORD = /^[A-Z0-9&]{1,8}-[A-Z0-9]{1,10}$/i;
const TIME_RANGE = /(\d{1,2}:\d{2})\s*([AP])\.?M\.?\s*-\s*(\d{1,2}:\d{2})\s*([AP])\.?M\.?/gi;

/** The meetings in one row's Days/Times/Location cell (words in reading order). */
export function meetingsOf(words: readonly Word[]): SectionMeeting[] {
  const days: Word[] = [];
  const places: Word[] = [];
  const rest: Word[] = [];
  for (const w of words) {
    if (DAY_WORD(w.text)) days.push(w);
    else if (PLACE_WORD.test(w.text) && !w.text.includes(':')) places.push(w);
    else rest.push(w);
  }
  // The time text with each word's place in it, so a match can be traced to its lines.
  let text = '';
  const starts: number[] = [];
  for (const w of rest) {
    if (text !== '') text += ' ';
    starts.push(text.length);
    text += w.text;
  }
  const wordAt = (offset: number) => {
    let k = 0;
    while (k + 1 < starts.length && (starts[k + 1] ?? Infinity) <= offset) k += 1;
    return rest[k];
  };
  const found: { time: string; top: number; bottom: number; days: Word[]; places: Word[] }[] = [];
  let leftover = '';
  let last = 0;
  for (const m of text.matchAll(TIME_RANGE)) {
    const first = wordAt(m.index);
    const end = wordAt(m.index + m[0].length - 1);
    leftover += text.slice(last, m.index);
    last = m.index + m[0].length;
    if (first === undefined || end === undefined) continue;
    found.push({ time: m[0], top: first.v, bottom: end.v, days: [], places: [] });
  }
  leftover += text.slice(last);
  if (found.length === 0 && (days.length > 0 || places.length > 0)) {
    // Days or a room with no readable time: one meeting that will be reported unreadable.
    found.push({ time: leftover.trim(), top: -Infinity, bottom: Infinity, days: [], places: [] });
    leftover = '';
  }
  const nearest = (w: Word) => {
    let best = found[0];
    let bestGap = Infinity;
    for (const f of found) {
      const gap = w.v < f.top ? f.top - w.v : w.v > f.bottom ? w.v - f.bottom : 0;
      if (gap < bestGap) {
        best = f;
        bestGap = gap;
      }
    }
    return best;
  };
  for (const w of days) nearest(w)?.days.push(w);
  for (const w of places) nearest(w)?.places.push(w);
  const join = (ws: readonly Word[]) =>
    [...ws]
      .sort((a, b) => a.v - b.v || a.x1 - b.x1)
      .map((w) => w.text)
      .join(' ');
  const meetings = found.map((f) => ({ days: join(f.days), time: f.time, place: join(f.places) }));
  // Anything else in the cell ("TBA") is a meeting that cannot be read, reported as such.
  if (leftover.trim() !== '') meetings.push({ days: '', time: leftover.trim(), place: '' });
  return meetings;
}

/** The class list's rows, or null when no page has its header. */
export function classListRows(pages: readonly (readonly Word[])[]): SectionRow[] | null {
  let header: Header | null = null;
  let left: number[] = [];
  const body: { word: Word; column: string }[] = [];
  for (const words of pages) {
    const here = findHeader(words);
    // On a page with the header, only what is below it is the table.
    const kept = here === null ? words : words.filter((w) => w.v > here.bottom);
    if (here !== null) {
      header = here;
      left = edges(here, kept);
    }
    if (header === null) continue;
    const tableLeft = left[0] ?? Infinity;
    for (const word of kept) {
      if (word.x1 < tableLeft) continue;
      let i = 0;
      left.forEach((edge, k) => {
        if (word.x1 >= edge) i = k;
      });
      body.push({ word, column: header.cells[i]?.key ?? '' });
    }
  }
  if (header === null) return null;

  // Row starts: a subject code with a course number on the same line.
  const sameLine = (a: Word, b: Word) => Math.abs(a.v - b.v) <= 0.5 * a.size;
  const numbers = body.filter((b) => b.column === REQUIRED.number && COURSE.test(b.word.text));
  const starts = body
    .filter((b) => b.column === REQUIRED.subject && SUBJECT.test(b.word.text))
    .filter((b) => numbers.some((n) => sameLine(b.word, n.word)))
    .map((b) => b.word);

  const rows: { start: Word; cells: Map<string, Word[]> }[] = [];
  let at = 0;
  for (const { word, column } of body) {
    for (let next = starts[at]; next !== undefined && word.v >= next.v - 0.5 * next.size;) {
      rows.push({ start: next, cells: new Map() });
      at += 1;
      next = starts[at];
    }
    const row = rows[rows.length - 1];
    if (row === undefined) continue; // above the first row
    row.cells.set(column, [...(row.cells.get(column) ?? []), word]);
  }

  return rows.map(({ start, cells }) => {
    const cell = (c: Column) =>
      [...(cells.get(REQUIRED[c]) ?? [])].sort((a, b) => a.v - b.v || a.x1 - b.x1);
    const first = (c: Column) => cell(c)[0]?.text ?? '';
    return {
      subject: start.text,
      number: cell('number').find((w) => COURSE.test(w.text) && sameLine(start, w))?.text ?? '',
      component: first('component'),
      section: first('section'),
      status: first('status'),
      delivery: cell('delivery')
        .map((w) => w.text)
        .join(' '),
      meetings: meetingsOf(cell('meetings')),
    };
  });
}
