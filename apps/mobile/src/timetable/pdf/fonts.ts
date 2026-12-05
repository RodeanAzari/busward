import { nameOf, type PdfDocument } from './document';
import { Lexer, PdfName, PdfOp, parseValue, type PdfDict, type PdfValue } from './syntax';

// Turning the bytes a page shows into text and glyph widths (ISO 32000-1 §9.6–9.10). Text comes
// from the font's ToUnicode CMap when it has one (every font in browser-printed PDFs does);
// simple fonts without one fall back to their /Differences glyph names, then to Latin-1, which
// is right for the ASCII a timetable uses. Widths come from /W (composite fonts) or /Widths.

export interface Glyph {
  readonly text: string;
  /** Advance in thousandths of the font size. */
  readonly width: number;
  /** A single-byte code 32, which word spacing (Tw) applies to. */
  readonly isSpace: boolean;
}

export interface Font {
  glyphs(shown: Uint8Array): Glyph[];
}

/** Caps for one CMap, so a hostile range cannot build a huge table. */
const MAX_MAPPINGS = 70_000;

/** A parsed ToUnicode or encoding CMap. */
export interface CMap {
  /** [byte length, low, high] for each codespace range. */
  readonly spaces: readonly (readonly [number, number, number])[];
  readonly map: ReadonlyMap<number, string>;
}

function bytesToInt(b: Uint8Array): number {
  let v = 0;
  for (const x of b) v = v * 256 + x;
  return v;
}

/** UTF-16BE bytes (a CMap destination) to a string. */
function utf16(b: Uint8Array): string {
  let out = '';
  for (let i = 0; i + 1 < b.length; i += 2)
    out += String.fromCharCode((b[i] ?? 0) * 256 + (b[i + 1] ?? 0));
  if (b.length === 1) out = String.fromCharCode(b[0] ?? 0);
  return out;
}

/** Add `n` to the last UTF-16 unit of `dst` (bfrange with one destination string). */
function bump(dst: Uint8Array, n: number): string {
  const s = utf16(dst);
  if (s.length === 0) return s;
  return s.slice(0, -1) + String.fromCharCode((s.charCodeAt(s.length - 1) + n) & 0xffff);
}

/** Read the codespace ranges and bfchar/bfrange mappings of a CMap stream. */
export function parseCMap(data: Uint8Array): CMap {
  const lex = new Lexer(data);
  const spaces: [number, number, number][] = [];
  const map = new Map<number, string>();
  const operands: PdfValue[] = [];
  let mode: 'space' | 'char' | 'range' | null = null;
  for (;;) {
    const v = parseValue(lex, false);
    if (v === undefined) break;
    if (!(v instanceof PdfOp)) {
      operands.push(v);
      if (mode === null && operands.length > 64) operands.shift();
      if (mode === 'space' && operands.length === 2) {
        const [lo, hi] = operands;
        if (
          lo instanceof Uint8Array &&
          hi instanceof Uint8Array &&
          lo.length === hi.length &&
          lo.length > 0
        ) {
          spaces.push([lo.length, bytesToInt(lo), bytesToInt(hi)]);
        }
        operands.length = 0;
      } else if (mode === 'char' && operands.length === 2) {
        const [src, dst] = operands;
        if (src instanceof Uint8Array && map.size < MAX_MAPPINGS) {
          if (dst instanceof Uint8Array) map.set(bytesToInt(src), utf16(dst));
          else if (dst instanceof PdfName) map.set(bytesToInt(src), glyphNameText(dst.name) ?? '');
        }
        operands.length = 0;
      } else if (mode === 'range' && operands.length === 3) {
        const [lo, hi, dst] = operands;
        if (lo instanceof Uint8Array && hi instanceof Uint8Array) {
          const a = bytesToInt(lo);
          const b = bytesToInt(hi);
          for (let c = a; c <= b && map.size < MAX_MAPPINGS; c++) {
            if (dst instanceof Uint8Array) {
              map.set(c, bump(dst, c - a));
            } else if (Array.isArray(dst)) {
              const item = dst[c - a];
              if (!(item instanceof Uint8Array)) break;
              map.set(c, utf16(item));
            }
          }
        }
        operands.length = 0;
      }
      continue;
    }
    switch (v.op) {
      case 'begincodespacerange':
        mode = 'space';
        break;
      case 'beginbfchar':
        mode = 'char';
        break;
      case 'beginbfrange':
        mode = 'range';
        break;
      case 'endcodespacerange':
      case 'endbfchar':
      case 'endbfrange':
        mode = null;
        break;
      default:
        break;
    }
    operands.length = 0;
  }
  return { spaces, map };
}

/** Glyph names a timetable needs, for simple fonts with /Differences and no ToUnicode. */
const NAMED: Record<string, string> = {
  space: ' ',
  hyphen: '-',
  minus: '-',
  endash: '-',
  period: '.',
  comma: ',',
  colon: ':',
  semicolon: ';',
  slash: '/',
  ampersand: '&',
  parenleft: '(',
  parenright: ')',
  zero: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
};

function glyphNameText(name: string): string | null {
  if (/^[A-Za-z]$/.test(name)) return name;
  const named = NAMED[name];
  if (named !== undefined) return named;
  const uni = /^uni([0-9A-F]{4})$/.exec(name);
  return uni === null ? null : String.fromCharCode(parseInt(uni[1] ?? '0', 16));
}

/** Split shown bytes into codes using codespace ranges (fixed `fallback` bytes without any). */
function splitCodes(shown: Uint8Array, spaces: CMap['spaces'], fallback: number): number[] {
  const codes: number[] = [];
  let i = 0;
  while (i < shown.length) {
    let len = fallback;
    if (spaces.length > 0) {
      len = 0;
      let v = 0;
      for (let n = 1; n <= 4 && i + n <= shown.length; n++) {
        v = v * 256 + (shown[i + n - 1] ?? 0);
        if (spaces.some(([l, lo, hi]) => l === n && v >= lo && v <= hi)) {
          len = n;
          break;
        }
      }
      if (len === 0) len = Math.min(...spaces.map(([l]) => l)); // not in any range: skip a code
    }
    codes.push(bytesToInt(shown.subarray(i, i + len)));
    i += len;
  }
  return codes;
}

/** /W of a CIDFont: "c [w1 w2 …]" and "cFirst cLast w". */
function cidWidths(doc: PdfDocument, w: PdfValue[] | null): Map<number, number> {
  const out = new Map<number, number>();
  if (w === null) return out;
  for (let i = 0; i < w.length && out.size < MAX_MAPPINGS;) {
    const first = doc.number(w[i]);
    const next = doc.resolve(w[i + 1]);
    if (first === null) break;
    if (Array.isArray(next)) {
      next.forEach((x, k) => {
        const n = doc.number(x);
        if (n !== null) out.set(first + k, n);
      });
      i += 2;
    } else {
      const last = doc.number(next);
      const width = doc.number(w[i + 2]);
      if (last === null || width === null) break;
      for (let c = first; c <= last && out.size < MAX_MAPPINGS; c++) out.set(c, width);
      i += 3;
    }
  }
  return out;
}

const fontCache = new WeakMap<PdfDict, Font>();

/** The font a /Font resource entry describes. Never throws for a malformed font. */
export function loadFont(doc: PdfDocument, dict: PdfDict): Font {
  const cached = fontCache.get(dict);
  if (cached !== undefined) return cached;
  const font = buildFont(doc, dict);
  fontCache.set(dict, font);
  return font;
}

function buildFont(doc: PdfDocument, dict: PdfDict): Font {
  const subtype = nameOf(doc.resolve(dict.get('Subtype')));
  const toUnicodeData = doc.stream(dict.get('ToUnicode'));
  const toUnicode = toUnicodeData === null ? null : parseCMap(toUnicodeData);

  if (subtype === 'Type0') {
    const descendant = doc.dictOf(doc.arrayOf(dict.get('DescendantFonts'))?.[0]);
    const widths = cidWidths(doc, descendant === null ? null : doc.arrayOf(descendant.get('W')));
    const dw = (descendant === null ? null : doc.number(descendant.get('DW'))) ?? 1000;
    // Identity-H/V (what browsers write) uses two-byte codes equal to the CID; an embedded
    // encoding CMap says how long its codes are.
    const encoding = doc.resolve(dict.get('Encoding'));
    const encData = encoding instanceof PdfName ? null : doc.stream(dict.get('Encoding'));
    const spaces = encData === null ? [] : parseCMap(encData).spaces;
    return {
      glyphs: (shown) =>
        splitCodes(shown, spaces, 2).map((code) => ({
          text: toUnicode?.map.get(code) ?? '',
          width: widths.get(code) ?? dw,
          isSpace: false,
        })),
    };
  }

  // Simple fonts: one byte per code.
  const first = doc.number(dict.get('FirstChar')) ?? 0;
  const widthList = doc.arrayOf(dict.get('Widths')) ?? [];
  const matrix = doc.arrayOf(dict.get('FontMatrix'));
  // Type3 widths are in glyph space; FontMatrix scales them to text space.
  const scale = subtype === 'Type3' ? (doc.number(matrix?.[0]) ?? 0.001) * 1000 : 1;
  const differences = new Map<number, string>();
  const enc = doc.dictOf(dict.get('Encoding'));
  const diffs = enc === null ? null : doc.arrayOf(enc.get('Differences'));
  let code = 0;
  for (const d of diffs ?? []) {
    const r = doc.resolve(d);
    if (typeof r === 'number') code = r;
    else if (r instanceof PdfName) differences.set(code++, r.name);
  }
  return {
    glyphs: (shown) =>
      [...shown].map((c) => {
        const named = differences.get(c);
        const text =
          toUnicode !== null
            ? (toUnicode.map.get(c) ?? '')
            : named !== undefined
              ? (glyphNameText(named) ?? '')
              : subtype === 'Type3'
                ? ''
                : c >= 32 && c !== 127
                  ? String.fromCharCode(c)
                  : '';
        const w = doc.number(widthList[c - first]);
        return { text, width: w === null ? 500 : w * scale, isSpace: c === 32 };
      }),
  };
}
