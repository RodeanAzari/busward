// RFC 4180 CSV for GTFS .txt files. Each record keeps its exact source text (`raw`, including
// its line terminator) so fixtures can be cut from real files without re-serialising.

export interface CsvRecord {
  fields: string[];
  raw: string;
}

export interface CsvFile {
  /** The text began with a UTF-8 byte order mark (not part of `header.raw`). */
  bom: boolean;
  header: CsvRecord;
  rows: CsvRecord[];
}

const BOM = '\uFEFF';

const QUOTE = 34;
const COMMA = 44;
const CR = 13;
const LF = 10;

/**
 * Stream CSV text record by record, so a large file (LTC's stop_times.txt is 28 MB) is never
 * held as one array of records. `onRow` gets the fields, the record's exact source text and its
 * 1-based line among non-blank records (header = 1). Throws on an unterminated quote, text after
 * a closing quote, or a row whose width differs from the header.
 */
export function forEachCsvRow(
  text: string,
  onHeader: (fields: string[], raw: string) => void,
  onRow: (fields: string[], raw: string, line: number) => void,
): { bom: boolean } {
  const len = text.length;
  const bom = text.startsWith(BOM);
  let i = bom ? BOM.length : 0;
  let recordStart = i;
  let fields: string[] = [];
  let width = -1;
  let line = 0;

  const emit = (end: number) => {
    const raw = text.slice(recordStart, end);
    const blank = fields.length === 1 && fields[0] === '';
    if (!blank) {
      line++;
      if (width < 0) {
        fields = fields.map((f) => f.trim());
        width = fields.length;
        onHeader(fields, raw);
      } else {
        if (fields.length !== width) {
          throw new Error(
            `CSV: row ${String(line)} has ${String(fields.length)} fields, header has ${String(width)}`,
          );
        }
        onRow(fields, raw, line);
      }
    }
    fields = [];
    recordStart = end;
  };

  for (;;) {
    // One field.
    if (text.charCodeAt(i) === QUOTE) {
      let value = '';
      let from = i + 1;
      for (;;) {
        const q = text.indexOf('"', from);
        if (q < 0) throw new Error('CSV: unterminated quoted field');
        value += text.slice(from, q);
        if (text.charCodeAt(q + 1) === QUOTE) {
          value += '"';
          from = q + 2;
        } else {
          i = q + 1;
          break;
        }
      }
      const next = text.charCodeAt(i);
      if (i < len && next !== COMMA && next !== CR && next !== LF) {
        throw new Error(`CSV: unexpected text after a closing quote at line ${String(line + 1)}`);
      }
      fields.push(value);
    } else {
      let j = i;
      while (j < len) {
        const c = text.charCodeAt(j);
        if (c === COMMA || c === CR || c === LF) break;
        j++;
      }
      fields.push(text.slice(i, j));
      i = j;
    }

    // What ends it.
    if (i >= len) {
      emit(len);
      break;
    }
    const c = text.charCodeAt(i);
    if (c === COMMA) {
      i++;
      continue;
    }
    const end = c === CR && text.charCodeAt(i + 1) === LF ? i + 2 : i + 1;
    emit(end);
    i = end;
    if (i >= len) break;
  }
  if (width < 0) throw new Error('CSV: no header row');
  return { bom };
}

/** Parse CSV text into memory. Same rules as forEachCsvRow; use that for large files. */
export function parseCsv(text: string): CsvFile {
  let header: CsvRecord | undefined;
  const rows: CsvRecord[] = [];
  const { bom } = forEachCsvRow(
    text,
    (fields, raw) => (header = { fields, raw }),
    (fields, raw) => rows.push({ fields, raw }),
  );
  if (header === undefined) throw new Error('CSV: no header row');
  return { bom, header, rows };
}

/** Index of a header column, or -1. */
export function column(file: CsvFile, name: string): number {
  return file.header.fields.indexOf(name);
}
