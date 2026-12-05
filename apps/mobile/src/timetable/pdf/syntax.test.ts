import { describe, expect, it } from 'vitest';
import { Lexer, PdfError, PdfName, PdfOp, PdfRef, parseValue, type PdfValue } from './syntax';

// Expected values follow ISO 32000-1 §7.3 (literal and hex strings, names, arrays, dictionaries).

const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const text = (v: unknown) => (v instanceof Uint8Array ? String.fromCharCode(...v) : v);

function one(source: string, refs = false): PdfValue | PdfOp | undefined {
  return parseValue(new Lexer(bytes(source)), refs);
}

function all(source: string, refs = false): (PdfValue | PdfOp)[] {
  const lex = new Lexer(bytes(source));
  const out: (PdfValue | PdfOp)[] = [];
  for (let v = parseValue(lex, refs); v !== undefined; v = parseValue(lex, refs)) out.push(v);
  return out;
}

describe('literal strings', () => {
  it('reads every escape the spec defines', () => {
    expect(text(one(String.raw`(a\nb\rc\td\be\ff\(g\)h\\i)`))).toBe('a\nb\rc\td\be\ff(g)h\\i');
  });

  it('reads octal escapes of one to three digits and keeps the low byte', () => {
    expect(text(one(String.raw`(\101\60\0617\501)`))).toBe('A01' + '7' + 'A');
  });

  it('keeps balanced parentheses without escapes', () => {
    expect(text(one('(a(b(c))d)'))).toBe('a(b(c))d');
  });

  it('drops a backslash at the end of a line (continuation) and an unknown escape', () => {
    expect(text(one('(ab\\\ncd\\\r\nef\\q)'))).toBe('abcdefq');
  });

  it('stops at the end of the data when the string is not closed', () => {
    expect(text(one('(never closed'))).toBe('never closed');
  });
});

describe('hex strings', () => {
  it('ignores whitespace and pads an odd final digit with 0', () => {
    expect([...(one('<48 65\n6c 6C\t6f 4>') as Uint8Array)]).toEqual([
      0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x40,
    ]);
  });

  it('reads an empty one', () => {
    expect([...(one('<>') as Uint8Array)]).toEqual([]);
  });
});

describe('names, numbers and keywords', () => {
  it('decodes #xx in names and stops at delimiters', () => {
    const [a, b] = all('/A#20B/C');
    expect(a).toEqual(new PdfName('A B'));
    expect(b).toEqual(new PdfName('C'));
  });

  it('reads integers and reals in every form', () => {
    expect(all('1 -2 +3 .5 -.25 4. 0.0')).toEqual([1, -2, 3, 0.5, -0.25, 4, 0]);
  });

  it('reads true, false and null, and anything else as an operator', () => {
    expect(all("true false null Tj T* '")).toEqual([
      true,
      false,
      null,
      new PdfOp('Tj'),
      new PdfOp('T*'),
      new PdfOp("'"),
    ]);
  });

  it('skips comments', () => {
    expect(all('1 % a comment (not a string\n2')).toEqual([1, 2]);
  });
});

describe('arrays and dictionaries', () => {
  it('reads a TJ array with kerning numbers between strings', () => {
    const arr = one('[(A) -120 <42> 3.5 (C)]') as PdfValue[];
    expect(arr.map(text)).toEqual(['A', -120, 'B', 3.5, 'C']);
  });

  it('reads nested dictionaries and references only when asked', () => {
    const d = one('<</Type /Page /Kids [1 0 R 2 0 R] /Inner <</N 3>>>>', true) as Map<
      string,
      PdfValue
    >;
    expect(d.get('Type')).toEqual(new PdfName('Page'));
    expect(d.get('Kids')).toEqual([new PdfRef(1, 0), new PdfRef(2, 0)]);
    expect((d.get('Inner') as Map<string, PdfValue>).get('N')).toBe(3);
    expect(one('[1 0 R]', false)).toEqual([1, 0]);
  });

  it('does not take two numbers for a reference without R', () => {
    expect(one('[1 0 2]', true)).toEqual([1, 0, 2]);
  });

  it('ends an unclosed array or dictionary at the end of the data', () => {
    expect(one('[1 2')).toEqual([1, 2]);
    expect((one('<</A 1') as Map<string, PdfValue>).get('A')).toBe(1);
  });

  it('refuses nesting deeper than the cap instead of recursing without end', () => {
    expect(() => one('['.repeat(100))).toThrow(PdfError);
  });
});
