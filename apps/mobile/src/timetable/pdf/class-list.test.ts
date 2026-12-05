import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { classesOfRows, type SectionRow } from '../draft-my-schedule';
import { classListRows, meetingsOf } from './class-list';
import { readPdfGlyphs } from './extract';
import { pageWords, withoutFurniture, type Word } from './words';

// The table reader against the real Firefox sample, and against copies of its words moved the
// way other browsers and paper sizes would move them: a bigger scale and offset, the header
// repeated on the next page (Chrome repeats table headers), and a row broken across pages.

const PDF = new Uint8Array(
  readFileSync(
    new URL(
      '../../../../../data/fixtures/timetables/draft-my-schedule-firefox-android-2026.pdf',
      import.meta.url,
    ),
  ),
);
const PAGES = withoutFurniture(readPdfGlyphs(PDF).map((g, i) => pageWords(g, i)));
const ROWS = classListRows(PAGES);

/** A word at page `page`, baseline y, with v recomputed the way pageWords does. */
function moved(w: Word, change: Partial<Pick<Word, 'x1' | 'x2' | 'y' | 'size' | 'page'>>): Word {
  const next = { ...w, ...change };
  return { ...next, v: next.page * 100_000 - next.y };
}
const sorted = (words: Word[]) => words.sort((a, b) => a.v - b.v || a.x1 - b.x1);

describe('classListRows on the real sample', () => {
  it('finds one row per section, in order', () => {
    expect(ROWS?.map((r) => `${r.subject} ${r.number} ${r.component} ${r.section}`)).toEqual([
      'COMPSCI 1027A LEC 001',
      'COMPSCI 1027A LAB 005',
      'ECE 2205A LEC 001',
      'ECE 2205A TUT 003',
      'ECE 2231B LEC 001',
      'ECE 2231B TUT 002',
      'ECE 2231B LAB 005',
      'ECE 2233B LEC 001',
      'ECE 2233B TUT 002',
      'ECE 2233B LAB 004',
      'ECE 2236B LEC 001',
      'ECE 2236B TUT 002',
      'ECE 2236B LAB 004',
      'ECE 2240A LEC 001',
      'ECE 2240A TUT 002',
      'ECE 2240A LAB 005',
      'ECE 2242B LEC 001',
      'ECE 2242B LAB 004',
      'ECE 2277A LEC 002',
      'ECE 2277A TUT 006',
      'ECE 2277A LAB 010',
      'NMM 2270A LEC 001',
      'NMM 2270A TUT 009',
      'NMM 2276B LEC 001',
      'NMM 2276B TUT 006',
      'WRITING 2130F TUT 005',
      'WRITING 2130F LEC 650',
    ]);
  });

  it('rebuilds wrapped meetings: days beside the time, rooms on the first line', () => {
    const row = (n: string, c: string) =>
      ROWS?.find((r) => `${r.number} ${r.component}` === `${n} ${c}`);
    expect(row('2205A', 'LEC')?.meetings).toEqual([
      { days: 'Th', time: '1:30 PM - 2:30 PM', place: 'SSC-2024' },
      { days: 'Th', time: '6:30 PM - 8:30 PM', place: 'SEB-2100' },
    ]);
    expect(row('2270A', 'LEC')?.meetings).toEqual([
      { days: 'M W F', time: '8:30 AM - 9:30 AM', place: 'NCB-101' },
    ]);
    expect(row('2236B', 'LAB')?.meetings).toEqual([
      { days: 'Tu', time: '12:30 PM - 3:30 PM', place: '' },
    ]);
    expect(row('2130F', 'LEC')?.delivery).toBe('Distance Studies/ Online');
  });

  it('keeps the page furniture (address, chat link, page numbers) out of every row', () => {
    const all = JSON.stringify(ROWS);
    for (const junk of ['westernchat', 'https', 'of 7', '18:31', '2026-12-04']) {
      expect(all).not.toContain(junk);
    }
  });
});

describe('classListRows on moved copies of the sample', () => {
  const expected = classesOfRows(ROWS ?? [], new Map());

  it('reads the same at another scale and offset (another paper size or zoom)', () => {
    const scaled = PAGES.map((p) =>
      sorted(
        p.map((w) =>
          moved(w, {
            x1: w.x1 * 1.4 + 30,
            x2: w.x2 * 1.4 + 30,
            y: w.y * 1.4 - 80,
            size: w.size * 1.4,
          }),
        ),
      ),
    );
    expect(classesOfRows(classListRows(scaled) ?? [], new Map())).toEqual(expected);
  });

  it('reads the same when the header is repeated at the top of the next page', () => {
    const page4 = PAGES[3] ?? [];
    const subject = page4.find((w) => w.text === 'Subject');
    const header = page4.filter(
      (w) => subject !== undefined && w.y <= subject.y + 1 && w.y >= subject.y - 15,
    );
    expect(header.map((w) => w.text)).toContain('Days/Times/Location');
    const pages = PAGES.map((p, i) =>
      i === 4 ? sorted([...p, ...header.map((w) => moved(w, { page: 4, y: w.y + 30 }))]) : p,
    );
    expect(classesOfRows(classListRows(pages) ?? [], new Map())).toEqual(expected);
  });

  it('reads the same when a row breaks across pages', () => {
    // Move the end of page 4's last row (the rest of its time, "PM - 2:30 PM") to the top of
    // page 5, above the first row there.
    const page4 = PAGES[3] ?? [];
    const tail = page4.filter((w) => w.y < 115);
    expect(tail.map((w) => w.text).join(' ')).toContain('2:30');
    const pages = PAGES.map((p, i) => {
      if (i === 3) return p.filter((w) => w.y >= 115);
      if (i === 4) return sorted([...p, ...tail.map((w) => moved(w, { page: 4, y: w.y + 660 }))]);
      return p;
    });
    const rows = classListRows(pages);
    expect(rows?.find((r) => r.number === '2231B' && r.component === 'TUT')?.meetings).toEqual([
      { days: 'W', time: '12:30 PM - 2:30 PM', place: 'WSC-55' },
    ]);
    expect(classesOfRows(rows ?? [], new Map())).toEqual(expected);
  });

  it('finds no class list on pages without its header', () => {
    expect(classListRows(PAGES.slice(0, 3))).toBeNull();
    expect(classListRows([])).toBeNull();
  });
});

/** Synthetic words for one cell: [text, x, y] at size 8 on page 0. */
const cell = (...items: [string, number, number][]): Word[] =>
  items.map(([text, x, y]) => ({
    text,
    x1: x,
    x2: x + text.length * 4,
    y,
    size: 8,
    page: 0,
    v: -y,
  }));

describe('meetingsOf', () => {
  it('reads a time written on one line', () => {
    expect(
      meetingsOf(
        cell(
          ['Tu', 0, 100],
          ['9:30', 20, 100],
          ['AM', 40, 100],
          ['-', 52, 100],
          ['10:30', 58, 100],
          ['AM', 80, 100],
          ['TC-141', 100, 100],
        ),
      ),
    ).toEqual([{ days: 'Tu', time: '9:30 AM - 10:30 AM', place: 'TC-141' }]);
  });

  it('keeps two meetings apart and gives each the days and room beside it', () => {
    const words = cell(
      ['3:30', 20, 100],
      ['WSC-55', 40, 100],
      ['M', 0, 89],
      ['PM', 20, 89],
      ['-', 20, 78],
      ['5:30', 20, 67],
      ['PM', 20, 56],
      ['1:30', 20, 40],
      ['SEB-2200', 40, 40],
      ['PM', 20, 29],
      ['F', 0, 29],
      ['-', 20, 18],
      ['2:30', 20, 7],
      ['PM', 20, -4],
    );
    expect(meetingsOf(words)).toEqual([
      { days: 'M', time: '3:30 PM - 5:30 PM', place: 'WSC-55' },
      { days: 'F', time: '1:30 PM - 2:30 PM', place: 'SEB-2200' },
    ]);
  });

  it('reports a meeting it cannot read instead of guessing', () => {
    expect(meetingsOf(cell(['Tu', 0, 100], ['TBA', 20, 100]))).toEqual([
      { days: 'Tu', time: 'TBA', place: '' },
    ]);
    // A readable meeting next to unreadable text keeps both: the text is reported.
    expect(
      meetingsOf(
        cell(
          ['W', 0, 100],
          ['1:30', 20, 100],
          ['PM', 40, 100],
          ['-', 52, 100],
          ['2:30', 58, 100],
          ['PM', 80, 100],
          ['TBA', 20, 80],
        ),
      ),
    ).toEqual([
      { days: 'W', time: '1:30 PM - 2:30 PM', place: '' },
      { days: '', time: 'TBA', place: '' },
    ]);
  });

  it('gives no meetings for an empty cell, which the caller reports as no meeting time', () => {
    expect(meetingsOf([])).toEqual([]);
    const row: SectionRow = {
      subject: 'ECE',
      number: '2240A',
      component: 'LAB',
      section: '005',
      status: 'ENROLLED',
      delivery: 'In Person',
      meetings: [],
    };
    expect(classesOfRows([row], new Map()).skipped.map((s) => s.reason)).toEqual([
      'no_meeting_time',
    ]);
  });

  it('never takes a time with am/pm missing', () => {
    const m = meetingsOf(
      cell(['M', 0, 100], ['08:30', 20, 100], ['-', 40, 100], ['09:30', 50, 100]),
    );
    expect(
      classesOfRows(
        [
          {
            subject: 'ECE',
            number: '1',
            component: 'LEC',
            section: '1',
            status: '',
            delivery: '',
            meetings: m,
          },
        ],
        new Map(),
      ),
    ).toEqual({
      classes: [],
      skipped: [
        { subject: 'ECE', number: '1', component: 'LEC', section: '1', reason: 'unreadable' },
      ],
    });
  });
});
