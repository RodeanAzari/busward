import { parseDraftMySchedule, type TimetableResult } from './draft-my-schedule';

// Reading the file the student picked (CLAUDE.md §10.5): the file is untrusted. It is size-checked
// before it is read, read as text only (never rendered or executed), parsed on the phone, and
// never uploaded. Only the parsed classes leave this module; the file and its text do not.

/** §10.5 size cap. A saved timetable page is about 100 kB. */
export const MAX_TIMETABLE_BYTES = 15 * 1024 * 1024;

/** What the picker hands back, narrowed to what reading needs. */
export interface PickedFile {
  /** Bytes; 0 when the file is missing or its size is unknown. */
  readonly size: number;
  text(): Promise<string>;
  /** Removes any copy the picker made for the app. Called once, whatever happened. */
  discard(): void;
}

export type ReadOutcome =
  | { readonly kind: 'read'; readonly page: Extract<TimetableResult, { ok: true }> }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'too_big' }
  | { readonly kind: 'read_failed'; readonly error: unknown }
  /** Not a saved Draft My Schedule page, or one with no classes on it. */
  | { readonly kind: 'not_a_timetable' };

/** The file's text, or null when it is over the cap. */
async function textOf(file: PickedFile): Promise<string | null> {
  if (file.size > MAX_TIMETABLE_BYTES) return null;
  const html = await file.text();
  // The size can be unknown (0) for some providers, so check the text too. A JS string's length
  // in UTF-16 units is never more than its UTF-8 byte count.
  return html.length > MAX_TIMETABLE_BYTES ? null : html;
}

/**
 * Pick a file and read it. `pick` resolves null when the student cancels. A failure inside the
 * picker or while reading comes back as `read_failed` with the error, so the screen always has
 * words to show.
 */
export async function readTimetable(pick: () => Promise<PickedFile | null>): Promise<ReadOutcome> {
  let html: string | null;
  try {
    const file = await pick();
    if (file === null) return { kind: 'cancelled' };
    try {
      html = await textOf(file);
    } finally {
      file.discard();
    }
  } catch (error) {
    return { kind: 'read_failed', error };
  }
  if (html === null) return { kind: 'too_big' };
  const page = parseDraftMySchedule(html);
  if (!page.ok || (page.classes.length === 0 && page.skipped.length === 0)) {
    return { kind: 'not_a_timetable' };
  }
  return { kind: 'read', page };
}
