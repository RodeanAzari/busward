import { describe, expect, it } from 'vitest';
import { column, forEachCsvRow, parseCsv } from './csv.ts';

// Row shapes follow LTC's real stop_times.txt and stops.txt (CLAUDE.md §4.1 item 8).

describe('parseCsv', () => {
  it('keeps space-padded GTFS times exactly as written', () => {
    const f = parseCsv('trip_id,departure_time\r\n123, 6:04:00\r\n124,26:03:00\r\n');
    expect(f.rows.map((r) => r.fields)).toEqual([
      ['123', ' 6:04:00'],
      ['124', '26:03:00'],
    ]);
  });

  it('gives each record its exact source text, line ending included', () => {
    const text = 'a,b\r\n1,2\n3,4';
    const f = parseCsv(text);
    expect(f.header.raw).toBe('a,b\r\n');
    expect(f.rows.map((r) => r.raw)).toEqual(['1,2\n', '3,4']);
    expect(f.header.raw + f.rows.map((r) => r.raw).join('')).toBe(text);
  });

  it('reads quoted commas, doubled quotes and line breaks inside quotes', () => {
    const f = parseCsv('stop_id,stop_name\nX1,"Richmond, at ""Cheapside""\nNB"\nX2,plain\n');
    expect(f.rows[0]?.fields).toEqual(['X1', 'Richmond, at "Cheapside"\nNB']);
    expect(f.rows[0]?.raw).toBe('X1,"Richmond, at ""Cheapside""\nNB"\n');
    expect(f.rows[1]?.fields).toEqual(['X2', 'plain']);
  });

  it('detects a byte order mark and keeps it out of the header', () => {
    const f = parseCsv('﻿route_id,route_short_name\n02,02\n');
    expect(f.bom).toBe(true);
    expect(f.header.fields).toEqual(['route_id', 'route_short_name']);
    expect(f.header.raw).toBe('route_id,route_short_name\n');
    expect(parseCsv('a\n1\n').bom).toBe(false);
  });

  it('trims header names but never values', () => {
    const f = parseCsv('stop_id , stop_code\n A , 20 \n');
    expect(column(f, 'stop_code')).toBe(1);
    expect(f.rows[0]?.fields).toEqual([' A ', ' 20 ']);
  });

  it('keeps empty fields, including a trailing one', () => {
    expect(parseCsv('a,b,c\n1,,\n').rows[0]?.fields).toEqual(['1', '', '']);
  });

  it('skips blank lines', () => {
    expect(parseCsv('a\n1\n\n2\n\n').rows.map((r) => r.fields)).toEqual([['1'], ['2']]);
  });

  it('returns no rows for a header-only file', () => {
    expect(parseCsv('a,b\n').rows).toEqual([]);
  });

  it('rejects a row with the wrong number of fields, naming the line', () => {
    expect(() => parseCsv('a,b\n1,2\n3\n')).toThrow(/row 3 has 1 fields, header has 2/);
  });

  it('rejects an unterminated quote', () => {
    expect(() => parseCsv('a\n"open\n')).toThrow(/unterminated/);
  });

  it('rejects text after a closing quote', () => {
    expect(() => parseCsv('a,b\n"x"y,1\n')).toThrow(/after a closing quote at line 2/);
  });

  it('streams rows with their line numbers', () => {
    const seen: [string[], number][] = [];
    forEachCsvRow(
      'a,b\n1,2\n\n3,4\n',
      () => undefined,
      (fields, _raw, line) => seen.push([fields, line]),
    );
    expect(seen).toEqual([
      [['1', '2'], 2],
      [['3', '4'], 3],
    ]);
  });

  it('rejects an empty file', () => {
    expect(() => parseCsv('')).toThrow(/no header/);
  });

  it('reports a missing column as -1', () => {
    expect(column(parseCsv('a\n'), 'b')).toBe(-1);
  });
});
