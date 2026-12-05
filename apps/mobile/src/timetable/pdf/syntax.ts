// PDF object syntax (ISO 32000-1 §7.2–7.3): the lexer and value parser shared by the file
// structure and by page content streams. The input is an untrusted file (CLAUDE.md §10.5), so
// every loop advances or stops, nesting is capped, and nothing is executed.

/** A PDF name such as /Font, kept apart from strings. */
export class PdfName {
  constructor(readonly name: string) {}
}

/** An indirect reference "12 0 R". */
export class PdfRef {
  constructor(
    readonly num: number,
    readonly gen: number,
  ) {}
}

/** A bare keyword: a content-stream operator, or obj/endobj/stream/R in the file structure. */
export class PdfOp {
  constructor(readonly op: string) {}
}

export type PdfDict = Map<string, PdfValue>;
/** Strings are raw bytes: what they mean depends on the font that shows them. */
export type PdfValue =
  number | boolean | null | PdfName | PdfRef | Uint8Array | PdfValue[] | PdfDict;

/** Thrown for input this reader will not handle; callers turn it into a refusal. */
export class PdfError extends Error {
  override readonly name = 'PdfError';
}

const MAX_NESTING = 32;

const isWhite = (c: number) =>
  c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09 || c === 0x0c || c === 0x00;
const isDelim = (c: number) =>
  c === 0x28 || // (
  c === 0x29 || // )
  c === 0x3c || // <
  c === 0x3e || // >
  c === 0x5b || // [
  c === 0x5d || // ]
  c === 0x7b || // {
  c === 0x7d || // }
  c === 0x2f || // /
  c === 0x25; // %
const isRegular = (c: number) => !isWhite(c) && !isDelim(c);

/** The one-character escapes of literal strings: n r t b f ( ) and backslash. */
const ESCAPES: Readonly<Record<number, number>> = {
  0x6e: 0x0a,
  0x72: 0x0d,
  0x74: 0x09,
  0x62: 0x08,
  0x66: 0x0c,
  0x28: 0x28,
  0x29: 0x29,
  0x5c: 0x5c,
};

function hexValue(c: number): number {
  if (c >= 0x30 && c <= 0x39) return c - 0x30;
  if (c >= 0x41 && c <= 0x46) return c - 0x37;
  if (c >= 0x61 && c <= 0x66) return c - 0x57;
  return -1;
}

/** Tokens: values that need no nesting, plus structural punctuation. */
type Token =
  | { readonly t: 'value'; readonly v: number | boolean | null | PdfName | Uint8Array }
  | { readonly t: 'op'; readonly v: string }
  | { readonly t: '[' | ']' | '<<' | '>>' | '{' | '}' }
  | { readonly t: 'eof' };

export class Lexer {
  pos: number;

  constructor(
    readonly bytes: Uint8Array,
    start = 0,
    readonly end = bytes.length,
  ) {
    this.pos = start;
  }

  private at(i: number): number {
    return i < this.end ? (this.bytes[i] ?? -1) : -1;
  }

  skipWhite(): void {
    for (;;) {
      const c = this.at(this.pos);
      if (c === -1) return;
      if (isWhite(c)) {
        this.pos += 1;
      } else if (c === 0x25) {
        // A comment runs to the end of the line.
        while (this.pos < this.end && this.at(this.pos) !== 0x0a && this.at(this.pos) !== 0x0d)
          this.pos += 1;
      } else {
        return;
      }
    }
  }

  next(): Token {
    this.skipWhite();
    const c = this.at(this.pos);
    if (c === -1) return { t: 'eof' };
    if (c === 0x28) return { t: 'value', v: this.literalString() };
    if (c === 0x3c) {
      if (this.at(this.pos + 1) === 0x3c) {
        this.pos += 2;
        return { t: '<<' };
      }
      return { t: 'value', v: this.hexString() };
    }
    if (c === 0x3e) {
      // ">>", or a stray ">" which is skipped as one byte.
      this.pos += this.at(this.pos + 1) === 0x3e ? 2 : 1;
      return { t: '>>' };
    }
    if (c === 0x5b || c === 0x5d || c === 0x7b || c === 0x7d) {
      this.pos += 1;
      return { t: String.fromCharCode(c) as '[' | ']' | '{' | '}' };
    }
    if (c === 0x2f) return { t: 'value', v: this.name() };
    if (c === 0x29) {
      this.pos += 1; // a stray ")"
      return this.next();
    }
    const startPos = this.pos;
    while (this.pos < this.end && isRegular(this.at(this.pos))) this.pos += 1;
    const word = latin1(this.bytes, startPos, this.pos);
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) return { t: 'value', v: Number(word) };
    if (word === 'true') return { t: 'value', v: true };
    if (word === 'false') return { t: 'value', v: false };
    if (word === 'null') return { t: 'value', v: null };
    return { t: 'op', v: word };
  }

  private name(): PdfName {
    this.pos += 1; // "/"
    let out = '';
    while (this.pos < this.end && isRegular(this.at(this.pos))) {
      const c = this.at(this.pos);
      const h1 = hexValue(this.at(this.pos + 1));
      const h2 = hexValue(this.at(this.pos + 2));
      if (c === 0x23 && h1 >= 0 && h2 >= 0) {
        out += String.fromCharCode(h1 * 16 + h2);
        this.pos += 3;
      } else {
        out += String.fromCharCode(c);
        this.pos += 1;
      }
    }
    return new PdfName(out);
  }

  private hexString(): Uint8Array {
    this.pos += 1; // "<"
    const out: number[] = [];
    let high = -1;
    while (this.pos < this.end) {
      const c = this.at(this.pos);
      this.pos += 1;
      if (c === 0x3e) break;
      const h = hexValue(c);
      if (h < 0) continue; // whitespace (or junk) inside a hex string is ignored
      if (high < 0) {
        high = h;
      } else {
        out.push(high * 16 + h);
        high = -1;
      }
    }
    if (high >= 0) out.push(high * 16); // an odd final digit is followed by 0
    return Uint8Array.from(out);
  }

  private literalString(): Uint8Array {
    this.pos += 1; // "("
    const out: number[] = [];
    let depth = 1;
    while (this.pos < this.end) {
      const c = this.at(this.pos);
      this.pos += 1;
      if (c === 0x28) {
        depth += 1;
      } else if (c === 0x29) {
        depth -= 1;
        if (depth === 0) break;
      } else if (c === 0x5c) {
        const e = this.at(this.pos);
        this.pos += 1;
        const mapped = ESCAPES[e];
        if (mapped !== undefined) {
          out.push(mapped);
        } else if (e >= 0x30 && e <= 0x37) {
          let v = e - 0x30;
          for (let k = 0; k < 2; k++) {
            const d = this.at(this.pos);
            if (d < 0x30 || d > 0x37) break;
            v = v * 8 + d - 0x30;
            this.pos += 1;
          }
          out.push(v & 0xff);
        } else if (e === 0x0d) {
          if (this.at(this.pos) === 0x0a) this.pos += 1; // line continuation
        } else if (e !== 0x0a && e !== -1) {
          out.push(e); // an unknown escape stands for the character itself
        }
        continue;
      }
      out.push(c);
    }
    return Uint8Array.from(out);
  }
}

/** Bytes as Latin-1 text, one character per byte. */
export function latin1(bytes: Uint8Array, start = 0, end = bytes.length): string {
  let out = '';
  for (let i = start; i < end; i += 8192) {
    out += String.fromCharCode(...bytes.subarray(i, Math.min(end, i + 8192)));
  }
  return out;
}

/**
 * Read one value at the lexer's position. Operators come back as PdfOp; "N G R" becomes a
 * PdfRef when `refs` is on (file structure, never content streams).
 */
export function parseValue(lexer: Lexer, refs: boolean, depth = 0): PdfValue | PdfOp | undefined {
  if (depth > MAX_NESTING) throw new PdfError('nesting too deep');
  const tok = lexer.next();
  switch (tok.t) {
    case 'eof':
      return undefined;
    case 'op':
      return new PdfOp(tok.v);
    case 'value': {
      if (refs && typeof tok.v === 'number' && Number.isInteger(tok.v) && tok.v >= 0) {
        const save = lexer.pos;
        const gen = lexer.next();
        if (gen.t === 'value' && typeof gen.v === 'number' && Number.isInteger(gen.v)) {
          const r = lexer.next();
          if (r.t === 'op' && r.v === 'R') return new PdfRef(tok.v, gen.v);
        }
        lexer.pos = save;
      }
      return tok.v;
    }
    case '[': {
      const arr: PdfValue[] = [];
      for (;;) {
        const v = parseValue(lexer, refs, depth + 1);
        if (v === undefined || (v instanceof PdfOp && v.op === ']')) return arr;
        if (!(v instanceof PdfOp)) arr.push(v);
      }
    }
    case '<<': {
      const dict: PdfDict = new Map();
      for (;;) {
        const key = parseValue(lexer, refs, depth + 1);
        if (key === undefined || (key instanceof PdfOp && key.op === '>>')) return dict;
        if (!(key instanceof PdfName)) continue; // junk where a key should be is skipped
        const value = parseValue(lexer, refs, depth + 1);
        if (value === undefined || (value instanceof PdfOp && value.op === '>>')) return dict;
        if (!(value instanceof PdfOp)) dict.set(key.name, value);
      }
    }
    case ']':
    case '>>':
    case '{':
    case '}':
      return new PdfOp(tok.t);
  }
}
