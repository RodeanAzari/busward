import type pg from 'pg';

/** Any connected client: a pg.Client, a pool, or a client checked out of a pool. */
export type Db = Pick<pg.ClientBase, 'query'>;

const BATCH = 20_000;

/**
 * Bulk insert with one array parameter per column (`unnest`), so a batch is a single
 * parameterised statement. Table and column names must be constants, never input.
 * With `ignoreConflicts`, rows that hit a unique or primary key already present are skipped.
 */
export async function insertRows(
  db: Db,
  table: string,
  columns: readonly (readonly [name: string, pgType: string])[],
  rows: readonly (readonly unknown[])[],
  options: { ignoreConflicts?: boolean } = {},
): Promise<void> {
  const names = columns.map(([n]) => n).join(', ');
  const arrays = columns.map(([, t], i) => `$${String(i + 1)}::${t}[]`).join(', ');
  const conflict = options.ignoreConflicts === true ? ' on conflict do nothing' : '';
  const text = `insert into ${table} (${names}) select * from unnest(${arrays})${conflict}`;
  for (let start = 0; start < rows.length; start += BATCH) {
    const batch = rows.slice(start, start + BATCH);
    await db.query(
      text,
      columns.map((_, c) => batch.map((r) => r[c])),
    );
  }
}
