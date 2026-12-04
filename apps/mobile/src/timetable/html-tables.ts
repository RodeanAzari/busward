// A minimal reader for the tables in an HTML page, enough for the Draft My Schedule timetable
// page (CLAUDE.md §6). Hermes has no DOMParser and the page is untrusted (§10.5), so this only
// collects text: nothing is executed, fetched or rendered. Scripts, styles and comments are
// dropped. Only <table>, <tr>, <td> and <th> give structure; every other tag is ignored.

export interface HtmlCell {
  /** The cell's own text with entities decoded and whitespace collapsed (nested tables excluded). */
  readonly text: string;
  readonly tables: readonly HtmlTable[];
}

export interface HtmlTable {
  readonly rows: readonly (readonly HtmlCell[])[];
}

interface OpenCell {
  text: string;
  tables: HtmlTable[];
}

interface OpenTable {
  rows: OpenCell[][];
  row: OpenCell[] | null;
  cell: OpenCell | null;
}

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/** Decode the entities the page uses; an unknown one is left as written. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith('#')) {
      const code =
        name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole;
    }
    return NAMED_ENTITIES[name.toLowerCase()] ?? whole;
  });
}

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Remove comments and the contents of script and style elements. */
function stripInvisible(html: string): string {
  return html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ');
}

const TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g;

/** Every outermost table in the page, with nested tables kept inside their cells. */
export function readTables(html: string): HtmlTable[] {
  const source = stripInvisible(html);
  const top: HtmlTable[] = [];
  const stack: OpenTable[] = [];
  const current = () => stack[stack.length - 1];

  const closeCell = (t: OpenTable) => {
    t.cell = null;
  };
  const closeRow = (t: OpenTable) => {
    closeCell(t);
    t.row = null;
  };
  const openCell = (t: OpenTable) => {
    closeCell(t);
    if (t.row === null) {
      t.row = [];
      t.rows.push(t.row);
    }
    t.cell = { text: '', tables: [] };
    t.row.push(t.cell);
  };
  const finish = (t: OpenTable): HtmlTable => ({
    rows: t.rows.map((row) =>
      row.map((c) => ({ text: collapse(decodeEntities(c.text)), tables: c.tables })),
    ),
  });
  const closeTable = () => {
    const t = stack.pop();
    if (t === undefined) return;
    const done = finish(t);
    const parent = current();
    if (parent === undefined) top.push(done);
    else if (parent.cell !== null) parent.cell.tables.push(done);
    // A table directly inside a row with no open cell is malformed; its rows are dropped.
  };
  const addText = (text: string) => {
    const t = current();
    if (t?.cell != null) t.cell.text += ` ${text}`;
  };

  let at = 0;
  for (const m of source.matchAll(TAG)) {
    addText(source.slice(at, m.index));
    at = m.index + m[0].length;
    const closing = m[1] === '/';
    const name = (m[2] ?? '').toLowerCase();
    const t = current();
    if (name === 'table') {
      if (closing) closeTable();
      else stack.push({ rows: [], row: null, cell: null });
    } else if (t === undefined) {
      continue;
    } else if (name === 'tr') {
      closeRow(t);
      if (!closing) {
        t.row = [];
        t.rows.push(t.row);
      }
    } else if (name === 'td' || name === 'th') {
      if (closing) closeCell(t);
      else openCell(t);
    } else if (name === 'br' || name === 'div' || name === 'p') {
      addText(' ');
    }
  }
  addText(source.slice(at));
  while (stack.length > 0) closeTable();
  return top;
}

/** All tables in the page, outermost first, depth-first. */
export function allTables(tables: readonly HtmlTable[]): HtmlTable[] {
  const out: HtmlTable[] = [];
  const visit = (t: HtmlTable) => {
    out.push(t);
    for (const row of t.rows) for (const cell of row) cell.tables.forEach(visit);
  };
  tables.forEach(visit);
  return out;
}

/** The page's visible text (scripts, styles and comments removed), whitespace collapsed. */
export function pageText(html: string): string {
  return collapse(decodeEntities(stripInvisible(html).replace(TAG, ' ')));
}
