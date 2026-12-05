import { describe, expect, it } from 'vitest';
import { readPdfGlyphs } from './extract';
import { PdfError } from './syntax';
import { onePagePdf } from './testing';

// Text positioning as ISO 32000-1 §9.4 defines it. The test font is Helvetica with every width
// 500 (half the font size per glyph) and no ToUnicode, so its text is Latin-1.

function glyphs(content: string, options?: Parameters<typeof onePagePdf>[1]) {
  const [page] = readPdfGlyphs(onePagePdf(content, options));
  return (page ?? []).map((g) => ({
    text: g.text,
    x: round(g.x),
    y: round(g.y),
    x2: round(g.x2),
    size: round(g.size),
  }));
}
const round = (n: number) => Math.round(n * 1000) / 1000;
const at = (content: string) => glyphs(content).map((g) => [g.text, g.x, g.y]);

describe('text positioning', () => {
  it('places each glyph and advances by its width', () => {
    expect(glyphs('BT /F1 10 Tf 100 700 Td (AB) Tj ET')).toEqual([
      { text: 'A', x: 100, y: 700, x2: 105, size: 10 },
      { text: 'B', x: 105, y: 700, x2: 110, size: 10 },
    ]);
  });

  it('moves by TJ numbers in thousandths of the font size, negative to the right', () => {
    expect(at('BT /F1 10 Tf 0 0 Td [(A) -1000 (B) 500 (C)] TJ ET')).toEqual([
      ['A', 0, 0],
      ['B', 15, 0],
      ['C', 15, 0],
    ]);
  });

  it('follows Td, TD (which sets the leading), TL and T*', () => {
    expect(at('BT /F1 10 Tf 14 TL (A) Tj T* (B) Tj 5 -20 TD (C) Tj T* (D) Tj ET')).toEqual([
      ['A', 0, 0],
      ['B', 0, -14],
      ['C', 5, -34],
      ['D', 5, -54],
    ]);
  });

  it('moves to the next line for \' and sets spacing for "', () => {
    expect(at('BT /F1 10 Tf 12 TL (A) Tj (B) \' 3 1 (C D) " ET')).toEqual([
      ['A', 0, 0],
      ['B', 0, -12],
      ['C', 0, -24],
      [' ', 6, -24], // C advances 5 + Tc 1
      ['D', 15, -24], // the space advances 5 + Tc 1 + Tw 3
    ]);
  });

  it('applies Tm and the CTM, and scales the size with them', () => {
    expect(glyphs('2 0 0 2 10 20 cm BT /F1 10 Tf 1 0 0 1 5 5 Tm (A) Tj ET')).toEqual([
      { text: 'A', x: 20, y: 30, x2: 30, size: 20 },
    ]);
  });

  it('restores the CTM on Q', () => {
    expect(at('q 2 0 0 2 50 50 cm Q BT /F1 10 Tf 1 0 0 1 5 5 Tm (A) Tj ET')).toEqual([['A', 5, 5]]);
  });

  it('applies horizontal scaling (Tz) and character spacing (Tc) to the advance', () => {
    expect(at('BT /F1 10 Tf 50 Tz 2 Tc (AB) Tj ET')).toEqual([
      ['A', 0, 0],
      ['B', 3.5, 0],
    ]);
  });

  it('starts each BT at the origin', () => {
    expect(at('BT /F1 10 Tf 50 50 Td (A) Tj ET BT (B) Tj ET')).toEqual([
      ['A', 50, 50],
      ['B', 0, 0],
    ]);
  });

  it('shows nothing before a font is set or with an unknown font', () => {
    expect(at('BT (A) Tj /F9 10 Tf (B) Tj ET')).toEqual([]);
  });
});

describe('form XObjects', () => {
  const form = (stream: string, matrix = '[1 0 0 1 0 50]') => ({
    dict: `/Type /XObject /Subtype /Form /Matrix ${matrix} /Resources <</Font <</F1 5 0 R>>>>`,
    stream,
  });

  it('draws a form through its /Matrix and the CTM at Do', () => {
    const extra = [form('BT /F1 10 Tf (Z) Tj ET')];
    expect(
      glyphs('q 1 0 0 1 100 0 cm /X1 Do Q', { resources: '/XObject <</X1 6 0 R>>', extra }),
    ).toEqual([{ text: 'Z', x: 100, y: 50, x2: 105, size: 10 }]);
  });

  it('stops a form that draws itself', () => {
    const extra = [
      {
        dict: '/Subtype /Form /Resources <</Font <</F1 5 0 R>> /XObject <</X1 6 0 R>>>>',
        stream: 'BT /F1 10 Tf (Z) Tj ET /X1 Do',
      },
    ];
    const out = glyphs('/X1 Do', { resources: '/XObject <</X1 6 0 R>>', extra });
    expect(out.length).toBeGreaterThan(0);
    expect(out.length).toBeLessThan(10);
  });
});

describe('content stream edge cases', () => {
  it('skips an inline image, even binary data that looks like operators', () => {
    const content = 'BI /W 2 /H 1 /BPC 8 /CS /G ID \x00(\xffEI) Tj\x01 EI BT /F1 10 Tf (A) Tj ET';
    expect(at(content)).toEqual([['A', 0, 0]]);
  });

  it('ignores operators with missing or wrong operands', () => {
    expect(at('BT /F1 10 Tf Td 1 2 3 Tm (A) Tj cm ET')).toEqual([['A', 0, 0]]);
  });

  it('refuses a stream with too many operators', () => {
    expect(() => readPdfGlyphs(onePagePdf('q Q '.repeat(250_000)))).toThrow(PdfError);
  });
});

describe('fonts', () => {
  it('reads two-byte codes of a Type0 font through ToUnicode, with /W widths', () => {
    const font =
      '<</Type /Font /Subtype /Type0 /Encoding /Identity-H /DescendantFonts [6 0 R] /ToUnicode 7 0 R>>';
    const extra = [
      '<</Type /Font /Subtype /CIDFontType2 /W [1 [600 700] 5 9 250] /DW 1000>>',
      {
        dict: '',
        stream:
          'begincmap 1 begincodespacerange <0000> <FFFF> endcodespacerange\n' +
          '2 beginbfchar <0001> <0048> <0002> <0069> endbfchar 1 beginbfrange <0005> <0006> <0030> endbfrange endcmap',
      },
    ];
    expect(glyphs('BT /F1 10 Tf <0001 0002 0005 0003> Tj ET', { font, extra })).toEqual([
      { text: 'H', x: 0, y: 0, x2: 6, size: 10 },
      { text: 'i', x: 6, y: 0, x2: 13, size: 10 },
      { text: '0', x: 13, y: 0, x2: 15.5, size: 10 },
      { text: '', x: 15.5, y: 0, x2: 25.5, size: 10 }, // unmapped: no text, default width
    ]);
  });

  it('reads a simple font by its /Differences glyph names when it has no ToUnicode', () => {
    const font =
      '<</Type /Font /Subtype /Type1 /FirstChar 65 /Widths [400 400] /Encoding <</Differences [65 /hyphen /B]>>>>';
    expect(at('BT /F1 10 Tf (ABC) Tj ET').length).toBe(3);
    expect(glyphs('BT /F1 10 Tf (ABC) Tj ET', { font }).map((g) => g.text)).toEqual([
      '-',
      'B',
      'C',
    ]);
  });
});
