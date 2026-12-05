import type { PlacedGlyph } from './content';
import { PdfError } from './syntax';

// From positioned glyphs to words, page furniture and reading-order text. Browsers print every
// glyph on its own, so words are rebuilt from geometry: glyphs on one baseline belong to one
// word until a space glyph or a gap wider than a fraction of the font size. All thresholds are
// relative to the font size, so page size and zoom do not matter.

export interface Word {
  readonly text: string;
  readonly x1: number;
  readonly x2: number;
  /** Baseline, PDF units (y up). */
  readonly y: number;
  readonly size: number;
  /** Page index from 0. */
  readonly page: number;
  /** Position down the whole document: grows down a page and from one page to the next. */
  readonly v: number;
}

/** Pages are far shorter than this, so page * STRIDE - y orders the whole document. */
const STRIDE = 100_000;
/** A real timetable page has well under 1,000 words; more is refused (CLAUDE.md §10.5). */
export const MAX_WORDS_PER_PAGE = 5_000;

/** Glyphs within this fraction of the font size vertically share a baseline. */
const SAME_LINE = 0.3;
/**
 * A horizontal gap wider than this fraction of the font size ends a word, and so does a change
 * of baseline: glyphs of one word are drawn one after another, while neighbouring table cells
 * can nearly touch (1027A and LEC are 2.2 pt apart in the Firefox sample, on baselines 0.7 pt
 * apart).
 */
const WORD_GAP = 0.15;
const SAME_BASELINE = 0.05;

/**
 * Characters that carry no text: controls, zero-width and format characters, and the Private
 * Use Area, where icon fonts put their pictures (the Firefox sample draws icons in the
 * Component and Status cells as U+E479 and U+E534).
 */
const INVISIBLE =
  // eslint-disable-next-line no-control-regex -- control characters are what this removes
  /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ue000-\uf8ff\ufeff\ufffd]/g;

/** The words of one page, top to bottom then left to right. Throws PdfError past the cap. */
export function pageWords(glyphs: readonly PlacedGlyph[], page: number): Word[] {
  const kept = glyphs
    .map((g) => ({ ...g, text: g.text.replace(INVISIBLE, '') }))
    .filter((g) => g.text !== '' && g.size > 0 && Number.isFinite(g.x) && Number.isFinite(g.y));
  kept.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: PlacedGlyph[][] = [];
  for (const g of kept) {
    const line = lines[lines.length - 1];
    const first = line?.[0];
    if (line !== undefined && first !== undefined && first.y - g.y <= SAME_LINE * first.size) {
      line.push(g);
    } else {
      lines.push([g]);
    }
  }
  const words: Word[] = [];
  for (const line of lines) {
    line.sort((a, b) => a.x - b.x);
    let current: PlacedGlyph[] = [];
    const flush = () => {
      const first = current[0];
      const last = current[current.length - 1];
      if (first !== undefined && last !== undefined) {
        words.push({
          text: current.map((g) => g.text).join(''),
          x1: first.x,
          x2: Math.max(...current.map((g) => g.x2)),
          y: first.y,
          size: Math.max(...current.map((g) => g.size)),
          page,
          v: page * STRIDE - first.y,
        });
      }
      current = [];
    };
    for (const g of line) {
      if (g.text.trim() === '') {
        flush();
        continue;
      }
      const prev = current[current.length - 1];
      const size = Math.max(g.size, prev?.size ?? 0);
      if (
        prev !== undefined &&
        (g.x - prev.x2 > WORD_GAP * size || Math.abs(g.y - prev.y) > SAME_BASELINE * size)
      )
        flush();
      current.push(g);
    }
    flush();
  }
  if (words.length > MAX_WORDS_PER_PAGE) throw new PdfError('too many words on a page');
  return words.sort((a, b) => a.v - b.v || a.x1 - b.x1);
}

/** Words on one baseline (within the shared tolerance), from words sorted by v then x. */
function linesOf(words: readonly Word[]): Word[][] {
  const lines: Word[][] = [];
  for (const w of words) {
    const line = lines[lines.length - 1];
    const first = line?.[0];
    if (line !== undefined && first !== undefined && w.v - first.v <= SAME_LINE * first.size) {
      line.push(w);
    } else {
      lines.push([w]);
    }
  }
  for (const line of lines) line.sort((a, b) => a.x1 - b.x1);
  return lines;
}

/**
 * Drop what the browser prints on every page: the title and address at the top, page number
 * and date at the bottom, and fixed elements of the web page (Western's chat link). A run of
 * words counts when the same text (digits ignored, so "1 of 7" matches "2 of 7") sits at the
 * same place on every page. Needs two pages or more.
 */
export function withoutFurniture(pages: readonly (readonly Word[])[]): Word[][] {
  if (pages.length < 2) return pages.map((p) => [...p]);
  const runsOf = (words: readonly Word[]) => {
    const runs: { key: string; words: Word[] }[] = [];
    for (const line of linesOf(words)) {
      let run: Word[] = [];
      const flush = () => {
        const first = run[0];
        if (first !== undefined) {
          const text = run.map((w) => w.text.replace(/\d+/g, '#')).join(' ');
          runs.push({
            key: `${String(Math.round(first.y))}|${String(Math.round(first.x1))}|${text}`,
            words: run,
          });
        }
        run = [];
      };
      for (const w of line) {
        const prev = run[run.length - 1];
        if (prev !== undefined && w.x1 - prev.x2 > w.size) flush();
        run.push(w);
      }
      flush();
    }
    return runs;
  };
  const perPage = pages.map(runsOf);
  const counts = new Map<string, number>();
  for (const runs of perPage) {
    for (const key of new Set(runs.map((r) => r.key))) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return perPage.map((runs) =>
    runs
      .filter((r) => counts.get(r.key) !== pages.length)
      .flatMap((r) => r.words)
      .sort((a, b) => a.v - b.v || a.x1 - b.x1),
  );
}

/**
 * The document's text in reading order: words joined into blocks (a line and the lines just
 * below that overlap it horizontally, like the lines of one class in the weekly grid), blocks
 * ordered page by page, top to bottom, then left to right.
 */
export function readingText(pages: readonly (readonly Word[])[]): string {
  const out: string[] = [];
  for (const words of pages) {
    const parent = words.map((_, i) => i);
    const find = (i: number): number => {
      let r = i;
      while (parent[r] !== r) {
        const up = parent[r] ?? r;
        parent[r] = parent[up] ?? up; // path halving keeps the trees shallow
        r = up;
      }
      return r;
    };
    // Words are sorted by v, so only nearby words need comparing.
    for (let i = 0; i < words.length; i++) {
      const a = words[i];
      if (a === undefined) continue;
      for (let j = i + 1; j < words.length; j++) {
        const b = words[j];
        if (b === undefined) continue;
        const size = Math.max(a.size, b.size);
        const dv = b.v - a.v;
        if (dv > 2 * size) break;
        const sameLine = dv <= SAME_LINE * size;
        const joined = sameLine
          ? b.x1 - a.x2 < size && a.x1 - b.x2 < size
          : b.x1 < a.x2 + 0.5 * size && a.x1 < b.x2 + 0.5 * size;
        if (joined) parent[find(j)] = find(i);
      }
    }
    const blocks = new Map<number, Word[]>();
    words.forEach((w, i) => {
      const root = find(i);
      const block = blocks.get(root) ?? [];
      block.push(w);
      blocks.set(root, block);
    });
    const ordered = [...blocks.values()].sort((a, b) => {
      const ta = a[0];
      const tb = b[0];
      return ta === undefined || tb === undefined ? 0 : ta.v - tb.v || ta.x1 - tb.x1;
    });
    for (const block of ordered)
      out.push(
        linesOf(block)
          .map((l) => l.map((w) => w.text).join(' '))
          .join(' '),
      );
  }
  return out.join('\n');
}
