import { inflate, type Budget } from './inflate';
import {
  Lexer,
  PdfError,
  PdfName,
  PdfOp,
  PdfRef,
  latin1,
  parseValue,
  type PdfDict,
  type PdfValue,
} from './syntax';

// The file structure of a PDF (ISO 32000-1 §7.5): objects, streams and the page tree. Objects
// are found by scanning for "N G obj" rather than trusting the xref table, which is cheap at a
// timetable's size and survives a damaged or missing xref. A later definition of the same object
// wins, as with incremental updates. Object streams are read; encrypted files are refused.

export const LIMITS = {
  /** Decompressed bytes over the whole file (CLAUDE.md §10.5). */
  inflated: 50 * 1024 * 1024,
  objects: 100_000,
  /** §10.5: a timetable is a few pages. */
  pages: 10,
  /** One stream's encoded size; the file itself is already capped at 15 MB. */
  stream: 15 * 1024 * 1024,
} as const;

export interface PdfPage {
  readonly dict: PdfDict;
  /** Resources, inherited from the page tree when the page has none. */
  readonly resources: PdfDict;
}

interface Located {
  /** Offset just after "obj", or the decoded object stream and offset within it. */
  readonly bytes: Uint8Array;
  readonly at: number;
}

const OBJ_HEADER = /(\d{1,10})\s+(\d{1,5})\s+obj\b/g;

export class PdfDocument {
  private readonly located = new Map<number, Located>();
  private readonly cache = new Map<number, PdfValue>();
  private readonly streams = new Map<number, Uint8Array>();
  private readonly resolving = new Set<number>();
  readonly budget: Budget = { left: LIMITS.inflated };
  private readonly trailer: PdfDict;

  constructor(readonly bytes: Uint8Array) {
    const head = latin1(bytes, 0, Math.min(bytes.length, 1024));
    if (!head.includes('%PDF-')) throw new PdfError('not a PDF');
    const text = latin1(bytes);
    for (const m of text.matchAll(OBJ_HEADER)) {
      if (this.located.size >= LIMITS.objects) throw new PdfError('too many objects');
      this.located.set(Number(m[1]), { bytes, at: m.index + m[0].length });
    }
    this.trailer = this.findTrailer(text);
    if (this.trailer.has('Encrypt')) throw new PdfError('encrypted');
    this.readObjectStreams();
  }

  /** The last "trailer" dictionary, or the last cross-reference stream's dictionary. */
  private findTrailer(text: string): PdfDict {
    const at = text.lastIndexOf('trailer');
    if (at >= 0) {
      const v = parseValue(new Lexer(this.bytes, at + 'trailer'.length), true);
      if (v instanceof Map) return v;
    }
    let found: PdfDict = new Map();
    for (const [num] of this.located) {
      const d = this.dictOf(this.get(num));
      if (d !== null && nameOf(d.get('Type')) === 'XRef') found = d;
    }
    return found;
  }

  /** Register objects stored inside object streams, unless also defined in the file itself. */
  private readObjectStreams(): void {
    for (const [num] of [...this.located]) {
      const d = this.dictOf(this.get(num));
      if (d === null || nameOf(d.get('Type')) !== 'ObjStm') continue;
      const data = this.stream(num);
      const n = this.number(d.get('N'));
      const first = this.number(d.get('First'));
      if (data === null || n === null || first === null) continue;
      const lex = new Lexer(data);
      for (let i = 0; i < n && i < LIMITS.objects; i++) {
        const objNum = parseValue(lex, false);
        const offset = parseValue(lex, false);
        if (typeof objNum !== 'number' || typeof offset !== 'number') break;
        if (this.located.size >= LIMITS.objects) throw new PdfError('too many objects');
        if (!this.located.has(objNum))
          this.located.set(objNum, { bytes: data, at: first + offset });
      }
    }
  }

  /** An object by number, or null when it does not exist. */
  get(num: number): PdfValue {
    const cached = this.cache.get(num);
    if (cached !== undefined) return cached;
    const where = this.located.get(num);
    if (where === undefined || this.resolving.has(num)) return null;
    this.resolving.add(num);
    try {
      const v = parseValue(new Lexer(where.bytes, where.at), true);
      const value = v === undefined || v instanceof PdfOp ? null : v;
      this.cache.set(num, value);
      return value;
    } finally {
      this.resolving.delete(num);
    }
  }

  /** Follow references (a chain is cut after a few hops). */
  resolve(v: PdfValue | undefined): PdfValue {
    let out: PdfValue = v ?? null;
    for (let hops = 0; out instanceof PdfRef && hops < 8; hops++) out = this.get(out.num);
    return out instanceof PdfRef ? null : out;
  }

  dictOf(v: PdfValue | undefined): PdfDict | null {
    const r = this.resolve(v);
    return r instanceof Map ? r : null;
  }

  arrayOf(v: PdfValue | undefined): PdfValue[] | null {
    const r = this.resolve(v);
    return Array.isArray(r) ? r : null;
  }

  number(v: PdfValue | undefined): number | null {
    const r = this.resolve(v);
    return typeof r === 'number' && Number.isFinite(r) ? r : null;
  }

  /**
   * The decoded data of the stream object `num`, or of the stream a reference points at; null
   * when it is not a stream or uses a filter this reader does not support.
   */
  stream(ref: number | PdfValue | undefined): Uint8Array | null {
    const num = typeof ref === 'number' ? ref : ref instanceof PdfRef ? ref.num : null;
    if (num === null) return null;
    const cached = this.streams.get(num);
    if (cached !== undefined) return cached;
    const where = this.located.get(num);
    if (where === undefined || where.bytes !== this.bytes) return null; // object streams hold no streams
    const dict = this.dictOf(this.get(num));
    if (dict === null) return null;
    const lex = new Lexer(this.bytes, where.at);
    parseValue(lex, true); // the dictionary
    const kw = parseValue(lex, true);
    if (!(kw instanceof PdfOp) || kw.op !== 'stream') return null;
    let start = lex.pos;
    if (this.bytes[start] === 0x0d) start += 1;
    if (this.bytes[start] === 0x0a) start += 1;
    const raw = this.bytes.subarray(start, start + this.rawLength(dict, start));
    if (raw.length > LIMITS.stream) throw new PdfError('stream too big');
    const decoded = this.decode(raw, dict);
    if (decoded !== null) this.streams.set(num, decoded);
    return decoded;
  }

  /** /Length when it is right; otherwise up to the next "endstream". */
  private rawLength(dict: PdfDict, start: number): number {
    const declared = this.number(dict.get('Length'));
    if (declared !== null && declared >= 0 && start + declared <= this.bytes.length) {
      const after = latin1(
        this.bytes,
        start + declared,
        Math.min(this.bytes.length, start + declared + 20),
      );
      if (/^\s*endstream/.test(after)) return declared;
    }
    const text = latin1(this.bytes, start, Math.min(this.bytes.length, start + LIMITS.stream + 16));
    const end = text.indexOf('endstream');
    let len = end < 0 ? text.length : end;
    // Drop the end-of-line that comes before "endstream".
    if (len > 0 && text[len - 1] === '\n') len -= 1;
    if (len > 0 && text[len - 1] === '\r') len -= 1;
    return len;
  }

  private decode(raw: Uint8Array, dict: PdfDict): Uint8Array | null {
    const filter = this.resolve(dict.get('Filter'));
    const filters = (Array.isArray(filter) ? filter : filter === null ? [] : [filter]).map((f) =>
      nameOf(this.resolve(f)),
    );
    let data = raw;
    for (const f of filters) {
      if (f === 'FlateDecode' || f === 'Fl') {
        data = inflate(data, this.budget);
      } else {
        return null; // images and other encodings are not needed for text
      }
    }
    if (filters.length > 0 && this.hasPredictor(dict)) return null;
    return data;
  }

  private hasPredictor(dict: PdfDict): boolean {
    const parms = this.dictOf(dict.get('DecodeParms'));
    const predictor = parms === null ? null : this.number(parms.get('Predictor'));
    return predictor !== null && predictor > 1;
  }

  /** Pages in order. Throws PdfError when there are none or more than the limit. */
  pages(): PdfPage[] {
    const root = this.dictOf(this.trailer.get('Root')) ?? this.findCatalog();
    const top = root === null ? null : this.dictOf(root.get('Pages'));
    if (top === null) throw new PdfError('no page tree');
    const out: PdfPage[] = [];
    const seen = new Set<PdfDict>();
    const walk = (node: PdfDict, inherited: PdfDict | null, depth: number) => {
      if (depth > 16 || seen.has(node)) return;
      seen.add(node);
      const resources = this.dictOf(node.get('Resources')) ?? inherited;
      const kids = this.arrayOf(node.get('Kids'));
      if (kids === null) {
        if (out.length >= LIMITS.pages) throw new PdfError('too many pages');
        out.push({ dict: node, resources: resources ?? new Map<string, PdfValue>() });
        return;
      }
      for (const kid of kids) {
        const d = this.dictOf(kid);
        if (d !== null) walk(d, resources, depth + 1);
      }
    };
    walk(top, null, 0);
    if (out.length === 0) throw new PdfError('no pages');
    return out;
  }

  private findCatalog(): PdfDict | null {
    let found: PdfDict | null = null;
    for (const [num] of this.located) {
      const d = this.dictOf(this.get(num));
      if (d !== null && nameOf(d.get('Type')) === 'Catalog') found = d;
    }
    return found;
  }

  /** A page's content: one stream or several joined, as the spec allows. */
  contents(page: PdfPage): Uint8Array {
    const c = page.dict.get('Contents');
    const list = c instanceof PdfRef ? (this.arrayOf(c) ?? [c]) : Array.isArray(c) ? c : [];
    const parts = list.map((r) => this.stream(r)).filter((s): s is Uint8Array => s !== null);
    const size = parts.reduce((n, p) => n + p.length + 1, 0);
    const out = new Uint8Array(size);
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      out[at + p.length] = 0x0a; // streams split mid-line are not allowed, so a newline is safe
      at += p.length + 1;
    }
    return out;
  }
}

export function nameOf(v: PdfValue | undefined): string | null {
  return v instanceof PdfName ? v.name : null;
}
