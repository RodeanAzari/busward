import pg from 'pg';

export function createPool(databaseUrl: string): pg.Pool {
  return new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    connectionTimeoutMillis: 2_000,
    query_timeout: 2_000,
  });
}

/** True if the database answers a trivial query. Errors propagate to the caller to log. */
export async function pingDatabase(pool: pg.Pool): Promise<boolean> {
  const result = await pool.query('select 1 as ok');
  return result.rowCount === 1;
}
