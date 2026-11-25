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

/** Parse CSV text. Throws on an unterminated quote or a row whose width differs from the header. */
export function parseCsv(text: string): CsvFile {
  const records: CsvRecord[] = [];
  const start = text.startsWith(BOM) ? BOM.length : 0;
  let i = start;
  let recordStart = start;
  let fields: string[] = [];
  let field = '';
  let quoted = false;

  const endRecord = (end: number) => {
    fields.push(field);
    records.push({ fields, raw: text.slice(recordStart, end) });
    fields = [];
    field = '';
    recordStart = end;
  };

  while (i < text.length) {
    const c = text.charAt(i);
    if (quoted) {
      if (c === '"') {
        if (text.charAt(i + 1) === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else {
        field += c;
      }
      i++;
      continue;
    }
    if (c === '"' && field === '') {
      quoted = true;
      i++;
    } else if (c === ',') {
      fields.push(field);
      field = '';
      i++;
    } else if (c === '\r' && text[i + 1] === '\n') {
      endRecord(i + 2);
      i += 2;
    } else if (c === '\n' || c === '\r') {
      endRecord(i + 1);
      i++;
    } else {
      field += c;
      i++;
    }
  }
  if (quoted) throw new Error('CSV: unterminated quoted field');
  if (recordStart < text.length) endRecord(text.length);

  // Blank lines (often a trailing one) carry no record.
  const nonBlank = records.filter((r) => !(r.fields.length === 1 && r.fields[0] === ''));
  const [header, ...rows] = nonBlank;
  if (header === undefined) throw new Error('CSV: no header row');
  header.fields = header.fields.map((f) => f.trim());
  rows.forEach((r, n) => {
    if (r.fields.length !== header.fields.length) {
      throw new Error(
        `CSV: row ${String(n + 2)} has ${String(r.fields.length)} fields, header has ${String(header.fields.length)}`,
      );
    }
  });
  return { bom: start > 0, header, rows };
}

/** Index of a header column, or -1. */
export function column(file: CsvFile, name: string): number {
  return file.header.fields.indexOf(name);
}
