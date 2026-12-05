import { describe, expect, it } from 'vitest';
import type { PlacedGlyph } from './content';
import { pageWords, readingText, withoutFurniture, type Word } from './words';

/** Glyphs of `text` from x at baseline y, each `advance` wide, font size 10. */
function run(text: string, x: number, y: number, advance = 5): PlacedGlyph[] {
  return Array.from(text, (c, i) => ({
    text: c,
    x: x + i * advance,
    x2: x + (i + 1) * advance,
    y,
    size: 10,
  }));
}
const texts = (words: readonly Word[]) => words.map((w) => w.text);

describe('pageWords', () => {
  it('splits words at space glyphs and at gaps, not between touching glyphs', () => {
    const glyphs = [...run('AM -', 0, 100), ...run('10:30', 40, 100), ...run('ok', 68, 100)];
    expect(texts(pageWords(glyphs, 0))).toEqual(['AM', '-', '10:30', 'ok']);
  });

  it('splits neighbouring cells on slightly different baselines even when they touch', () => {
    // Like 1027A and LEC in the Firefox sample (baselines 0.7 pt apart), but touching.
    const glyphs = [...run('1027A', 0, 705.9, 4.5), ...run('LEC', 23, 705.2, 4.5)];
    expect(texts(pageWords(glyphs, 0))).toEqual(['1027A', 'LEC']);
  });

  it('orders lines top to bottom and words left to right, whatever the drawing order', () => {
    const glyphs = [...run('low', 0, 50), ...run('right', 100, 100), ...run('left', 0, 100)];
    expect(texts(pageWords(glyphs, 0))).toEqual(['left', 'right', 'low']);
  });

  it('drops icon-font and invisible characters', () => {
    const glyphs = [...run('', 0, 100), ...run('LAB​', 20, 100)];
    expect(texts(pageWords(glyphs, 0))).toEqual(['LAB']);
  });

  it('puts later pages after earlier ones in v', () => {
    const [a] = pageWords(run('a', 0, 10), 0);
    const [b] = pageWords(run('b', 0, 700), 1);
    expect((a?.v ?? 0) < (b?.v ?? 0)).toBe(true);
  });
});

describe('withoutFurniture', () => {
  const page = (n: number, body: string) =>
    pageWords(
      [
        ...run('The University of Western Ontario', 0, 780),
        ...run(body, 50, 400),
        ...run(`${String(n)} of 3`, 0, 3),
        ...run('2026-12-04, 18:31', 500, 3),
      ],
      n - 1,
    );

  it('removes what repeats at the same place on every page, page numbers included', () => {
    const out = withoutFurniture([page(1, 'one'), page(2, 'two'), page(3, 'three')]);
    expect(out.map((p) => texts(p).join(' '))).toEqual(['one', 'two', 'three']);
  });

  it('keeps text that repeats on only some pages', () => {
    const out = withoutFurniture([page(1, 'same'), page(2, 'same'), page(3, 'other')]);
    expect(out.map((p) => texts(p).join(' '))).toEqual(['same', 'same', 'other']);
  });

  it('keeps everything on a single page', () => {
    expect(texts(withoutFurniture([page(1, 'one')])[0] ?? [])).toContain('Ontario');
  });
});

describe('readingText', () => {
  it('keeps the lines of one grid block together, block by block', () => {
    // Two classes side by side in a weekly grid: each is three stacked lines.
    const glyphs = [
      ...run('ECE 2240A', 100, 600),
      ...run('NMM 2270A', 300, 600),
      ...run('LEC 001', 100, 590),
      ...run('TUT 009', 300, 590),
      ...run('08:30 - 09:30', 95, 580),
      ...run('10:30 - 11:30', 295, 580),
    ];
    expect(readingText([pageWords(glyphs, 0)])).toBe(
      'ECE 2240A LEC 001 08:30 - 09:30\nNMM 2270A TUT 009 10:30 - 11:30',
    );
  });

  it('keeps a heading before the grid below it, and pages in order', () => {
    const p1 = pageWords([...run('Fall Session', 200, 700)], 0);
    const p2 = pageWords([...run('ECE 2240A', 100, 600), ...run('Winter Session', 200, 100)], 1);
    expect(readingText([p1, p2])).toBe('Fall Session\nECE 2240A\nWinter Session');
  });
});
