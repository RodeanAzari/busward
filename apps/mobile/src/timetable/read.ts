import { parseDraftMySchedule, type TimetableResult } from './draft-my-schedule';
import { looksLikePdf, parseTimetablePdf, type PdfTimetableResult } from './pdf/timetable-pdf';

// Reading the file the student picked (CLAUDE.md §10.5): the file is untrusted. It is size-checked
// before it is read, read as data only (never rendered or executed), parsed on the phone, and
// never uploaded. Only the parsed classes leave this module; the file and its contents do not.
//
// Two kinds of file are accepted: My Current Schedule printed to PDF (any phone browser) and the
// same page saved as a web page (.htm from a computer, or Chrome for Android's .mhtml, whose
// first part is the page's HTML as is). What the file holds decides which reader runs, not its
// name: a PDF starts with "%PDF-"; anything else goes to the HTML reader.

/** §10.5 size cap. A saved timetable page is about 100 kB, the printed PDF about 650 kB. */
export const MAX_TIMETABLE_BYTES = 15 * 1024 * 1024;

/** What the picker hands back, narrowed to what reading needs. */
export interface PickedFile {
  /** Bytes; 0 when the file is missing or its size is unknown. */
  readonly size: number;
  bytes(): Promise<Uint8Array>;
  text(): Promise<string>;
  /** Removes any copy the picker made for the app. Called once, whatever happened. */
  discard(): void;
}

export type ReadOutcome =
  | { readonly kind: 'read'; readonly page: Extract<TimetableResult, { ok: true }> }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'too_big' }
  | { readonly kind: 'read_failed'; readonly error: unknown }
  /** Not My Current Schedule (saved or printed), or one with no classes on it. */
  | { readonly kind: 'not_a_timetable' };

/** The file parsed, or null when it is over the cap. */
async function parse(file: PickedFile): Promise<PdfTimetableResult | null> {
  if (file.size > MAX_TIMETABLE_BYTES) return null;
  // The size can be unknown (0) for some providers, so check what was read too.
  const bytes = await file.bytes();
  if (bytes.length > MAX_TIMETABLE_BYTES) return null;
  if (looksLikePdf(bytes)) return parseTimetablePdf(bytes);
  const html = await file.text();
  // A JS string's length in UTF-16 units is never more than its UTF-8 byte count.
  return html.length > MAX_TIMETABLE_BYTES ? null : parseDraftMySchedule(html);
}

/**
 * Pick a file and read it. `pick` resolves null when the student cancels. A failure inside the
 * picker, while reading, or a PDF that cannot be read comes back as `read_failed` with the
 * error, so the screen always has words to show.
 */
export async function readTimetable(pick: () => Promise<PickedFile | null>): Promise<ReadOutcome> {
  let page: PdfTimetableResult | null;
  try {
    const file = await pick();
    if (file === null) return { kind: 'cancelled' };
    try {
      page = await parse(file);
    } finally {
      file.discard();
    }
  } catch (error) {
    return { kind: 'read_failed', error };
  }
  if (page === null) return { kind: 'too_big' };
  if (!page.ok) {
    return page.reason === 'unreadable'
      ? { kind: 'read_failed', error: page.error }
      : { kind: 'not_a_timetable' };
  }
  if (page.classes.length === 0 && page.skipped.length === 0) return { kind: 'not_a_timetable' };
  return { kind: 'read', page };
}
