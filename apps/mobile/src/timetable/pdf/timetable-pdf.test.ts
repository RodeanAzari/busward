import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseDraftMySchedule } from '../draft-my-schedule';
import { readPdfGlyphs } from './extract';
import { PdfError } from './syntax';
import { onePagePdf } from './testing';
import { looksLikePdf, parseTimetablePdf } from './timetable-pdf';
import { pageWords, readingText, withoutFurniture } from './words';

// The same founder's timetable, saved the same day two ways: the web page (.htm) and the page
// printed to PDF by Firefox for Android (name replaced, see data/fixtures/README.md). The PDF
// must give exactly what the web page gives; draft-my-schedule.test.ts spells that result out.

const fixture = (name: string) =>
  readFileSync(new URL(`../../../../../data/fixtures/timetables/${name}`, import.meta.url));

const PDF = new Uint8Array(fixture('draft-my-schedule-firefox-android-2026.pdf'));
const HTML = fixture('draft-my-schedule-current-2026.htm').toString('utf8');
const PRINTER_FRIENDLY = new Uint8Array(fixture('draft-my-schedule-2026.pdf'));

describe('parseTimetablePdf on the Firefox for Android sample', () => {
  it('gives exactly what the saved web page gives', () => {
    const web = parseDraftMySchedule(HTML);
    expect(web.ok && web.classes).toHaveLength(32); // the web reader's own tests pin these
    expect(parseTimetablePdf(PDF)).toEqual(web);
  });

  it('takes each session from the grids: fall and winter both appear', () => {
    const r = parseTimetablePdf(PDF);
    const sessions = r.ok ? new Set(r.classes.map((c) => c.session)) : null;
    expect(sessions).toEqual(new Set(['fall', 'winter']));
  });

  it('holds the placeholder name where the student name was, and nothing else changed', () => {
    const pages = withoutFurniture(readPdfGlyphs(PDF).map((g, i) => pageWords(g, i)));
    expect(readingText(pages)).toContain('Class List for First Last - Fall/Winter 2026');
  });
});

describe('parseTimetablePdf on other files', () => {
  it("refuses the site's Printer Friendly PDF: it has no Days/Times/Location column", () => {
    expect(parseTimetablePdf(PRINTER_FRIENDLY)).toEqual({ ok: false, reason: 'not_a_timetable' });
  });

  it('refuses a PDF with other text', () => {
    const r = parseTimetablePdf(
      onePagePdf('BT /F1 10 Tf 72 700 Td (Subject Status Section) Tj ET'),
    );
    expect(r).toEqual({ ok: false, reason: 'not_a_timetable' });
  });

  it('reports a file that is not a readable PDF, never throwing', () => {
    for (const bytes of [
      new Uint8Array(),
      Uint8Array.from('%PDF-1.4 garbage', (c) => c.charCodeAt(0)),
      PDF.subarray(0, 4096),
    ]) {
      const r = parseTimetablePdf(bytes);
      expect(r.ok).toBe(false);
      expect(!r.ok && r.reason).toBe('unreadable');
    }
  });

  it('survives damaged copies of the sample without throwing or hanging', () => {
    // A fixed-seed generator, so a failure here can be replayed.
    let seed = 12345;
    const rand = () => {
      seed = (seed * 48271) % 2147483647;
      return seed / 2147483647;
    };
    const started = Date.now();
    for (let i = 0; i < Number(process.env.PDF_FUZZ_RUNS ?? 12); i++) {
      const copy = PDF.slice();
      for (let k = 0; k < 20; k++)
        copy[Math.floor(rand() * copy.length)] = Math.floor(rand() * 256);
      const r = parseTimetablePdf(copy);
      // A refusal must be the reader's own (PdfError), never a crash inside it.
      if (!r.ok && r.reason === 'unreadable')
        expect(r.error, `run ${String(i)}`).toBeInstanceOf(PdfError);
    }
    expect(Date.now() - started).toBeLessThan(20_000);
  }, 30_000);
});

describe('looksLikePdf', () => {
  const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

  it('goes by the %PDF- header within the first kilobyte', () => {
    expect(looksLikePdf(PDF)).toBe(true);
    expect(looksLikePdf(bytes('\r\n%PDF-1.7'))).toBe(true);
    expect(looksLikePdf(bytes('<!DOCTYPE html><html>'))).toBe(false);
    expect(looksLikePdf(bytes(`${' '.repeat(1100)}%PDF-1.4`))).toBe(false);
    expect(looksLikePdf(new Uint8Array())).toBe(false);
  });
});
