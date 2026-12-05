import {
  academicYearOf,
  classesOfRows,
  sessionsByGrid,
  type TimetableResult,
} from '../draft-my-schedule';
import { classListRows } from './class-list';
import { readPdfGlyphs } from './extract';
import { pageWords, readingText, withoutFurniture } from './words';

// Reads the My Current Schedule page saved as a PDF (a phone browser's Print → Save as PDF;
// founder finding 2026-12-04). Same result as the saved web page: the class list gives every
// field, and the Fall and Winter grids give each section's session. Built against the Firefox
// for Android sample in data/fixtures/timetables. The file is untrusted (CLAUDE.md §10.5): the
// reader is bounded (pages, objects, decompressed bytes, operators) and any failure, ours or the
// file's, comes back as a result rather than an exception.

/** True when the bytes start like a PDF (the header may follow a little junk, as the spec allows). */
export function looksLikePdf(bytes: Uint8Array): boolean {
  const head = String.fromCharCode(...bytes.subarray(0, 1024));
  return head.includes('%PDF-');
}

export type PdfTimetableResult =
  | TimetableResult
  /** The file could not be read as a PDF (damaged, encrypted, or past a limit). */
  | { readonly ok: false; readonly reason: 'unreadable'; readonly error: unknown };

export function parseTimetablePdf(bytes: Uint8Array): PdfTimetableResult {
  try {
    const pages = withoutFurniture(readPdfGlyphs(bytes).map((glyphs, i) => pageWords(glyphs, i)));
    const rows = classListRows(pages);
    if (rows === null) return { ok: false, reason: 'not_a_timetable' };
    const text = readingText(pages);
    return {
      ok: true,
      academicYear: academicYearOf(text),
      ...classesOfRows(rows, sessionsByGrid(text)),
    };
  } catch (error) {
    // A damaged or hostile file, or a limit reached (PdfError), or a bug in this reader. The
    // caller reports it; nothing from the file is kept or shown.
    return { ok: false, reason: 'unreadable', error };
  }
}
