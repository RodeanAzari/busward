import { describe, expect, it } from 'vitest';
import { parseCMap } from './fonts';

// ToUnicode CMaps as ISO 32000-1 §9.10.3 and Adobe TN 5411 define them: codespace ranges,
// bfchar pairs, and bfrange in both forms (one destination incremented, or an array).

const cmap = (body: string) => parseCMap(Uint8Array.from(body, (c) => c.charCodeAt(0)));
const HEAD = '/CIDInit /ProcSet findresource begin 12 dict begin begincmap\n';
const TAIL = '\nendcmap CMapName currentdict /CMap defineresource pop end end';

describe('parseCMap', () => {
  it('reads bfchar with one- and two-byte sources and multi-character destinations', () => {
    const m = cmap(`${HEAD}3 beginbfchar
<05> <0020>
<0028> <0043>
<1F> <00660069>
endbfchar${TAIL}`);
    expect(m.map.get(0x05)).toBe(' ');
    expect(m.map.get(0x28)).toBe('C');
    expect(m.map.get(0x1f)).toBe('fi'); // a ligature maps to two characters
  });

  it('reads a surrogate pair as one character', () => {
    const m = cmap(`${HEAD}1 beginbfchar <01> <D83DDE00> endbfchar${TAIL}`);
    expect(m.map.get(1)).toBe('\u{1F600}');
  });

  it('reads bfrange with one destination, incrementing it', () => {
    const m = cmap(`${HEAD}1 beginbfrange <0010> <0012> <0041> endbfrange${TAIL}`);
    expect([0x10, 0x11, 0x12].map((c) => m.map.get(c))).toEqual(['A', 'B', 'C']);
    expect(m.map.has(0x13)).toBe(false);
  });

  it('reads bfrange with an array of destinations', () => {
    const m = cmap(`${HEAD}1 beginbfrange <01> <03> [<0058> <0059> <005A>] endbfrange${TAIL}`);
    expect([1, 2, 3].map((c) => m.map.get(c))).toEqual(['X', 'Y', 'Z']);
  });

  it('reads several blocks and the codespace ranges with their byte lengths', () => {
    const m = cmap(`${HEAD}2 begincodespacerange <00> <7F> <8000> <FFFF> endcodespacerange
1 beginbfchar <41> <0061> endbfchar
1 beginbfchar <8001> <0062> endbfchar${TAIL}`);
    expect(m.spaces).toEqual([
      [1, 0x00, 0x7f],
      [2, 0x8000, 0xffff],
    ]);
    expect(m.map.get(0x41)).toBe('a');
    expect(m.map.get(0x8001)).toBe('b');
  });

  it('caps a hostile range instead of building a huge table', () => {
    const m = cmap(`${HEAD}1 beginbfrange <00000000> <FFFFFFFF> <0041> endbfrange${TAIL}`);
    expect(m.map.size).toBeLessThanOrEqual(70_000);
  });

  it('reads a glyph-name destination', () => {
    const m = cmap(`${HEAD}2 beginbfchar <01> /A <02> /hyphen endbfchar${TAIL}`);
    expect([m.map.get(1), m.map.get(2)]).toEqual(['A', '-']);
  });
});
