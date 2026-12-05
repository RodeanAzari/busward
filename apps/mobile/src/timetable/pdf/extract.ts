import { pageGlyphs, type PlacedGlyph } from './content';
import { PdfDocument } from './document';

// The text of every page of a PDF with each glyph's position: the only thing the timetable
// reader needs from the file. Throws PdfError (or, for a bug, anything) on input it cannot read;
// the caller turns that into a refusal.

export type { PlacedGlyph } from './content';

export function readPdfGlyphs(bytes: Uint8Array): PlacedGlyph[][] {
  const doc = new PdfDocument(bytes);
  return doc.pages().map((page) => pageGlyphs(doc, doc.contents(page), page.resources));
}
