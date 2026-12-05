import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_TIMETABLE_BYTES, readTimetable, type PickedFile } from './read';

const fixture = (name: string) =>
  readFileSync(new URL(`../../../../data/fixtures/timetables/${name}`, import.meta.url));
const SAMPLE = fixture('draft-my-schedule-current-2026.htm').toString('utf8');
const PDF = fixture('draft-my-schedule-firefox-android-2026.pdf');
const PRINTER_FRIENDLY = fixture('draft-my-schedule-2026.pdf');
const CHROME_PAGE = fixture('draft-my-schedule-chrome-android-2026.mht');

/** A picked file holding `content` (text is stored as UTF-8). */
function file(
  content: string | Uint8Array,
  size = typeof content === 'string' ? Buffer.byteLength(content) : content.length,
): PickedFile & { reads: number; discards: number } {
  const bytes = typeof content === 'string' ? new Uint8Array(Buffer.from(content)) : content;
  const f = {
    size,
    reads: 0,
    discards: 0,
    bytes: () => {
      f.reads += 1;
      return Promise.resolve(bytes);
    },
    text: () => {
      f.reads += 1;
      return Promise.resolve(Buffer.from(bytes).toString('utf8'));
    },
    discard: () => {
      f.discards += 1;
    },
  };
  return f;
}

describe('readTimetable', () => {
  it('reads the real saved page, then discards the picked copy', async () => {
    const f = file(SAMPLE);
    const r = await readTimetable(() => Promise.resolve(f));
    expect(r.kind).toBe('read');
    expect(r.kind === 'read' && r.page.classes.length).toBe(32);
    expect(f.discards).toBe(1);
  });

  it('a cancelled pick does nothing', async () => {
    expect(await readTimetable(() => Promise.resolve(null))).toEqual({ kind: 'cancelled' });
  });

  it('refuses a file over 15 MB without reading it', async () => {
    const big = file(SAMPLE, MAX_TIMETABLE_BYTES + 1);
    expect(await readTimetable(() => Promise.resolve(big))).toEqual({ kind: 'too_big' });
    expect(big.reads).toBe(0);
    expect(big.discards).toBe(1);
  });

  it('reads a file of exactly 15 MB', async () => {
    const r = await readTimetable(() => Promise.resolve(file(SAMPLE, MAX_TIMETABLE_BYTES)));
    expect(r.kind).toBe('read');
  });

  it('refuses text over the cap even when the reported size was wrong', async () => {
    const huge = 'x'.repeat(MAX_TIMETABLE_BYTES + 1);
    expect(await readTimetable(() => Promise.resolve(file(huge, 0)))).toEqual({
      kind: 'too_big',
    });
  });

  it('says so when the picker or the read fails, instead of throwing', async () => {
    const picker = new Error('picker');
    expect(await readTimetable(() => Promise.reject(picker))).toEqual({
      kind: 'read_failed',
      error: picker,
    });
    const io = new Error('io');
    let discarded = false;
    const broken: PickedFile = {
      size: 10,
      bytes: () => Promise.reject(io),
      text: () => Promise.reject(io),
      discard: () => {
        discarded = true;
      },
    };
    expect(await readTimetable(() => Promise.resolve(broken))).toEqual({
      kind: 'read_failed',
      error: io,
    });
    expect(discarded).toBe(true);
  });

  it('another web page or an empty file is not a timetable', async () => {
    for (const text of ['<html><body><table><tr><td>Hello</td></tr></table></body></html>', '']) {
      expect(await readTimetable(() => Promise.resolve(file(text)))).toEqual({
        kind: 'not_a_timetable',
      });
    }
  });

  it('a class list with headers but no classes is not a timetable', async () => {
    const headers = [
      'Subject',
      'Status',
      'Course Number',
      'Component',
      'Section',
      'Days/Times/Location',
      'Delivery Type',
    ];
    const html = `<table><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></table>`;
    expect(await readTimetable(() => Promise.resolve(file(html)))).toEqual({
      kind: 'not_a_timetable',
    });
  });

  it('reads the printed PDF of the same page to the same classes', async () => {
    const f = file(new Uint8Array(PDF));
    const r = await readTimetable(() => Promise.resolve(f));
    const web = await readTimetable(() => Promise.resolve(file(SAMPLE)));
    expect(r.kind).toBe('read');
    expect(r).toEqual(web);
    expect(f.discards).toBe(1);
  });

  it('reads the page Chrome for Android saves (MHTML, with images) to the same classes', async () => {
    // The archive's first part is the page's HTML as is; the stylesheets and binary images after
    // it must not disturb the reader.
    const f = file(new Uint8Array(CHROME_PAGE));
    const r = await readTimetable(() => Promise.resolve(f));
    const web = await readTimetable(() => Promise.resolve(file(SAMPLE)));
    expect(r.kind).toBe('read');
    expect(r).toEqual(web);
    expect(f.discards).toBe(1);
  });

  it('goes by what the file holds, not what it claims to be', async () => {
    // A PDF whose bytes start with junk before %PDF- (allowed by the spec) is still a PDF; a web
    // page is read as text however it was picked.
    const junk = new Uint8Array([...Buffer.from('\r\n'), ...PDF]);
    expect((await readTimetable(() => Promise.resolve(file(junk)))).kind).toBe('read');
    expect((await readTimetable(() => Promise.resolve(file(SAMPLE)))).kind).toBe('read');
  });

  it('refuses the Printer Friendly PDF, which has no rooms, as not a timetable', async () => {
    const r = await readTimetable(() => Promise.resolve(file(new Uint8Array(PRINTER_FRIENDLY))));
    expect(r).toEqual({ kind: 'not_a_timetable' });
  });

  it('says a broken PDF could not be read, without throwing', async () => {
    for (const bytes of [
      Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj'),
      PDF.subarray(0, 1000),
      PDF.subarray(0, PDF.length / 2),
    ]) {
      const r = await readTimetable(() => Promise.resolve(file(new Uint8Array(bytes))));
      expect(r.kind).toBe('read_failed');
    }
  });

  it('refuses a PDF over 15 MB by what was read when the size was unknown', async () => {
    const big = new Uint8Array(MAX_TIMETABLE_BYTES + 1);
    big.set(Buffer.from('%PDF-1.4'));
    expect(await readTimetable(() => Promise.resolve(file(big, 0)))).toEqual({ kind: 'too_big' });
  });
});
