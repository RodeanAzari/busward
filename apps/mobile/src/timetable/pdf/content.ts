import { nameOf, type PdfDocument } from './document';
import { loadFont, type Font } from './fonts';
import { Lexer, PdfError, PdfName, PdfOp, parseValue, type PdfDict, type PdfValue } from './syntax';

// Running a page's content stream far enough to know where each glyph lands (ISO 32000-1 §8.4,
// §9.3–9.4). Only the text and graphics-state operators that move text are interpreted:
// q/Q/cm, BT/ET, Tf, Tc, Tw, Tz, TL, Ts, Td, TD, Tm, T*, Tj, TJ, ' and ", plus Do for form
// XObjects. Everything else is skipped. Nothing is drawn or executed.

/** One glyph in page space (PDF units, y up). */
export interface PlacedGlyph {
  readonly text: string;
  readonly x: number;
  /** Where the next glyph would start without kerning: x + advance. */
  readonly x2: number;
  /** Baseline. */
  readonly y: number;
  /** Font size in page units. */
  readonly size: number;
}

type Matrix = readonly [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** a × b, as in the spec (row vectors). */
function mul(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5],
  ];
}

interface TextState {
  font: Font | null;
  size: number;
  charSpace: number;
  wordSpace: number;
  scale: number;
  leading: number;
  rise: number;
}

interface GState {
  ctm: Matrix;
  text: TextState;
}

/** Work caps per page, so a hostile stream cannot loop the phone (CLAUDE.md §10.5). */
const MAX_OPS = 400_000;
const MAX_GLYPHS = 100_000;
const MAX_STACK = 64;
const MAX_FORM_DEPTH = 6;

interface Run {
  ops: number;
  readonly glyphs: PlacedGlyph[];
}

function asMatrix(values: readonly PdfValue[]): Matrix | null {
  if (values.length !== 6 || !values.every((v) => typeof v === 'number' && Number.isFinite(v)))
    return null;
  return [...values] as unknown as Matrix;
}

/** The glyphs a page shows, in drawing order. Throws PdfError when a work cap is hit. */
export function pageGlyphs(
  doc: PdfDocument,
  content: Uint8Array,
  resources: PdfDict,
): PlacedGlyph[] {
  const run: Run = { ops: 0, glyphs: [] };
  interpret(doc, content, resources, IDENTITY, run, 0);
  return run.glyphs;
}

function interpret(
  doc: PdfDocument,
  content: Uint8Array,
  resources: PdfDict,
  startCtm: Matrix,
  run: Run,
  depth: number,
): void {
  const lex = new Lexer(content);
  const stack: GState[] = [];
  let gs: GState = {
    ctm: startCtm,
    text: { font: null, size: 0, charSpace: 0, wordSpace: 0, scale: 1, leading: 0, rise: 0 },
  };
  let tm: Matrix = IDENTITY;
  let tlm: Matrix = IDENTITY;
  const operands: PdfValue[] = [];
  const fonts = doc.dictOf(resources.get('Font'));
  const xobjects = doc.dictOf(resources.get('XObject'));

  const num = (i: number): number => {
    const v = operands[i];
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  };
  const moveLine = (tx: number, ty: number) => {
    tlm = mul([1, 0, 0, 1, tx, ty], tlm);
    tm = tlm;
  };
  const show = (shown: Uint8Array) => {
    const t = gs.text;
    if (t.font === null) return;
    for (const g of t.font.glyphs(shown)) {
      const trm = mul(mul([t.size * t.scale, 0, 0, t.size, 0, t.rise], tm), gs.ctm);
      const advance =
        ((g.width / 1000) * t.size + t.charSpace + (g.isSpace ? t.wordSpace : 0)) * t.scale;
      const end = mul(mul([1, 0, 0, 1, advance, 0], tm), gs.ctm);
      if (run.glyphs.length >= MAX_GLYPHS) throw new PdfError('too many glyphs');
      run.glyphs.push({
        text: g.text,
        x: trm[4],
        x2: end[4],
        y: trm[5],
        size: Math.hypot(trm[2], trm[3]),
      });
      tm = mul([1, 0, 0, 1, advance, 0], tm);
    }
  };
  const kern = (n: number) => {
    const t = gs.text;
    tm = mul([1, 0, 0, 1, (-n / 1000) * t.size * t.scale, 0], tm);
  };

  for (;;) {
    const v = parseValue(lex, false);
    if (v === undefined) break;
    if (!(v instanceof PdfOp)) {
      if (operands.length < 64) operands.push(v);
      continue;
    }
    if ((run.ops += 1) > MAX_OPS) throw new PdfError('too many operators');
    const t = gs.text;
    switch (v.op) {
      case 'q':
        if (stack.length < MAX_STACK) stack.push({ ctm: gs.ctm, text: { ...t } });
        break;
      case 'Q':
        gs = stack.pop() ?? gs;
        break;
      case 'cm': {
        const m = asMatrix(operands);
        if (m !== null) gs = { ...gs, ctm: mul(m, gs.ctm) };
        break;
      }
      case 'BT':
        tm = IDENTITY;
        tlm = IDENTITY;
        break;
      case 'Tf': {
        const name = operands[0];
        const fontDict =
          name instanceof PdfName && fonts !== null ? doc.dictOf(fonts.get(name.name)) : null;
        t.font = fontDict === null ? null : loadFont(doc, fontDict);
        t.size = num(1);
        break;
      }
      case 'Tc':
        t.charSpace = num(0);
        break;
      case 'Tw':
        t.wordSpace = num(0);
        break;
      case 'Tz':
        t.scale = num(0) / 100;
        break;
      case 'TL':
        t.leading = num(0);
        break;
      case 'Ts':
        t.rise = num(0);
        break;
      case 'Td':
        moveLine(num(0), num(1));
        break;
      case 'TD':
        t.leading = -num(1);
        moveLine(num(0), num(1));
        break;
      case 'Tm': {
        const m = asMatrix(operands);
        if (m !== null) {
          tm = m;
          tlm = m;
        }
        break;
      }
      case 'T*':
        moveLine(0, -t.leading);
        break;
      case 'Tj':
      case "'":
      case '"': {
        if (v.op === '"') {
          t.wordSpace = num(0);
          t.charSpace = num(1);
        }
        if (v.op !== 'Tj') moveLine(0, -t.leading);
        const s = operands[operands.length - 1];
        if (s instanceof Uint8Array) show(s);
        break;
      }
      case 'TJ': {
        const arr = operands[0];
        if (Array.isArray(arr)) {
          for (const item of arr) {
            if (item instanceof Uint8Array) show(item);
            else if (typeof item === 'number' && Number.isFinite(item)) kern(item);
          }
        }
        break;
      }
      case 'Do': {
        const name = operands[0];
        if (!(name instanceof PdfName) || xobjects === null || depth >= MAX_FORM_DEPTH) break;
        const ref = xobjects.get(name.name);
        const form = doc.dictOf(ref);
        if (form === null || nameOf(doc.resolve(form.get('Subtype'))) !== 'Form') break;
        const data = doc.stream(ref);
        if (data === null) break;
        const m = asMatrix(doc.arrayOf(form.get('Matrix')) ?? []) ?? IDENTITY;
        const formResources = doc.dictOf(form.get('Resources')) ?? resources;
        interpret(doc, data, formResources, mul(m, gs.ctm), run, depth + 1);
        break;
      }
      case 'BI':
        skipInlineImage(lex);
        break;
      default:
        break;
    }
    operands.length = 0;
  }
}

/** Move past an inline image's binary data: to the "EI" that follows "ID". */
function skipInlineImage(lex: Lexer): void {
  const b = lex.bytes;
  let i = lex.pos;
  // Find "ID" followed by one whitespace byte.
  while (i + 2 < lex.end && !(b[i] === 0x49 && b[i + 1] === 0x44 && isSpace(b[i + 2]))) i += 1;
  i += 3;
  while (i + 2 <= lex.end) {
    if (
      isSpace(b[i - 1]) &&
      b[i] === 0x45 &&
      b[i + 1] === 0x49 &&
      (i + 2 === lex.end || isSpace(b[i + 2]))
    ) {
      lex.pos = i + 2;
      return;
    }
    i += 1;
  }
  lex.pos = lex.end;
}

const isSpace = (c: number | undefined) => c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;
