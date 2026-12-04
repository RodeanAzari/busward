import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_TIMETABLE_BYTES, readTimetable, type PickedFile } from './read';

const SAMPLE = readFileSync(
  new URL(
    '../../../../data/fixtures/timetables/draft-my-schedule-current-2026.htm',
    import.meta.url,
  ),
  'utf8',
);

function file(
  text: string,
  size = Buffer.byteLength(text),
): PickedFile & { reads: number; discards: number } {
  const f = {
    size,
    reads: 0,
    discards: 0,
    text: () => {
      f.reads += 1;
      return Promise.resolve(text);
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

  it('another web page, an empty file or a PDF read as text is not a timetable', async () => {
    for (const text of [
      '<html><body><table><tr><td>Hello</td></tr></table></body></html>',
      '',
      '%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj',
    ]) {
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
});
