import { zlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { LIMITS, PdfDocument } from './document';
import { readPdfGlyphs } from './extract';
import { PdfError } from './syntax';
import { onePagePdf, pdfFile } from './testing';

const enc = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
const latin1 = (b: Uint8Array) => String.fromCharCode(...b);
const textOf = (bytes: Uint8Array) =>
  readPdfGlyphs(bytes)
    .map((p) => p.map((g) => g.text).join(''))
    .join('|');

const SHOW = 'BT /F1 10 Tf (Hi) Tj ET';

describe('PdfDocument', () => {
  it('refuses a file that is not a PDF', () => {
    expect(() => new PdfDocument(enc('<html>hello</html>'))).toThrow(PdfError);
    expect(() => new PdfDocument(new Uint8Array())).toThrow(PdfError);
  });

  it('reads pages in page-tree order through nested Pages nodes', () => {
    const page = (n: number) =>
      `<</Type /Page /Parent 2 0 R /Contents ${String(n)} 0 R /Resources <</Font <</F1 9 0 R>>>>>>`;
    const bytes = pdfFile([
      '<</Type /Catalog /Pages 2 0 R>>',
      '<</Type /Pages /Kids [3 0 R 4 0 R] /Count 3>>',
      '<</Type /Pages /Kids [5 0 R 6 0 R] /Count 2>>',
      page(8), // c, last: the root's second kid
      page(10), // a
      page(7), // b
      { dict: '', stream: 'BT /F1 10 Tf (b) Tj ET' },
      { dict: '', stream: 'BT /F1 10 Tf (c) Tj ET' },
      '<</Type /Font /Subtype /Type1 /BaseFont /Helvetica>>',
      { dict: '', stream: 'BT /F1 10 Tf (a) Tj ET' },
    ]);
    expect(textOf(bytes)).toBe('a|b|c');
  });

  it('joins a page whose /Contents is an array of streams', () => {
    const bytes = pdfFile([
      '<</Type /Catalog /Pages 2 0 R>>',
      '<</Type /Pages /Kids [3 0 R] /Count 1>>',
      '<</Type /Page /Contents [4 0 R 5 0 R] /Resources <</Font <</F1 6 0 R>>>>>>',
      { dict: '', stream: 'BT /F1 10 Tf (A) Tj' },
      { dict: '', stream: '(B) Tj ET' },
      '<</Type /Font /Subtype /Type1 /BaseFont /Helvetica>>',
    ]);
    expect(textOf(bytes)).toBe('AB');
  });

  it('refuses more pages than the limit', () => {
    const n = LIMITS.pages + 1;
    const kids = Array.from({ length: n }, (_, i) => `${String(i + 3)} 0 R`).join(' ');
    const bytes = pdfFile([
      '<</Type /Catalog /Pages 2 0 R>>',
      `<</Type /Pages /Kids [${kids}] /Count ${String(n)}>>`,
      ...Array.from({ length: n }, () => '<</Type /Page /Parent 2 0 R>>'),
    ]);
    expect(() => new PdfDocument(bytes).pages()).toThrow(PdfError);
  });

  it('survives a page tree that loops', () => {
    const bytes = pdfFile([
      '<</Type /Catalog /Pages 2 0 R>>',
      '<</Type /Pages /Kids [2 0 R 3 0 R] /Count 1>>',
      '<</Type /Page /Parent 2 0 R>>',
    ]);
    expect(new PdfDocument(bytes).pages()).toHaveLength(1);
  });

  it('refuses an encrypted file', () => {
    const bytes = pdfFile(
      [
        '<</Type /Catalog /Pages 2 0 R>>',
        '<</Type /Pages /Kids [] /Count 0>>',
        '<</Filter /Standard>>',
      ],
      ' /Encrypt 3 0 R',
    );
    expect(() => new PdfDocument(bytes)).toThrow(PdfError);
  });

  it('stops a decompression bomb at the budget', () => {
    // 60 MB of spaces compresses to about 60 kB.
    const bomb = zlibSync(new Uint8Array(60 * 1024 * 1024).fill(0x20));
    const bytes = onePagePdf(SHOW, {
      extra: [{ dict: '/Filter /FlateDecode', stream: bomb }],
      resources: '/XObject <</X1 6 0 R>>',
    });
    const doc = new PdfDocument(bytes);
    expect(() => doc.stream(6)).toThrow(PdfError);
  });

  it('finds the stream end when /Length is wrong', () => {
    const good = latin1(onePagePdf(SHOW));
    const m = /\/Length (\d+)/.exec(good.slice(good.indexOf('4 0 obj')));
    const wrong = good.replace(`/Length ${m?.[1] ?? ''}`, '/Length 99999');
    expect(textOf(enc(wrong))).toBe('Hi');
  });

  it('reads a file whose xref and trailer are missing or wrong', () => {
    const good = latin1(onePagePdf(SHOW));
    expect(textOf(enc(good.slice(0, good.indexOf('xref'))))).toBe('Hi');
    expect(textOf(enc(good.replace(/startxref\n\d+/, 'startxref\n1')))).toBe('Hi');
  });

  it('reads objects stored in an object stream', () => {
    const inner = '<</Type /Pages /Kids [3 0 R] /Count 1>>';
    const header = `2 0 `;
    const bytes = pdfFile([
      '<</Type /Catalog /Pages 2 0 R>>',
      // Object 2 lives only in the object stream (object 6); this slot is a placeholder.
      'null',
      '<</Type /Page /Contents 4 0 R /Resources <</Font <</F1 5 0 R>>>>>>',
      { dict: '', stream: SHOW },
      '<</Type /Font /Subtype /Type1 /BaseFont /Helvetica>>',
      {
        dict: `/Type /ObjStm /N 1 /First ${String(header.length)}`,
        stream: header + inner,
        deflate: true,
      },
    ]);
    // Drop "2 0 obj" from the file so only the object stream defines it.
    const text = latin1(bytes).replace('2 0 obj\nnull\nendobj', 'x x xxx\nnull\nendobj');
    expect(textOf(enc(text))).toBe('Hi');
  });

  it('does not loop on references that point at each other', () => {
    const bytes = pdfFile(['<</Type /Catalog /Pages 2 0 R>>', '3 0 R', '2 0 R']);
    expect(() => new PdfDocument(bytes).pages()).toThrow(PdfError);
  });

  it('gives up on a damaged compressed stream with nothing in it', () => {
    const bytes = onePagePdf(SHOW, {
      extra: [{ dict: '/Filter /FlateDecode', stream: enc('\x78\x9c\xff\xff\xff\xff') }],
    });
    expect(() => new PdfDocument(bytes).stream(6)).toThrow(PdfError);
  });
});
