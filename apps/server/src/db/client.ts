import pg from 'pg';

export function createPool(databaseUrl: string): pg.Pool {
  return new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    // Hosted Postgres (Fly Managed Postgres through fly-proxy, DECISIONS 2026-12-04) sometimes
    // takes over 2 s to open a connection, so keep connections open and allow longer to connect.
    // Queries keep a short limit so a slow database cannot stall the alert loop for long.
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 5 * 60_000,
    keepAlive: true,
    query_timeout: 5_000,
  });
}

/** True if the database answers a trivial query. Errors propagate to the caller to log. */
export async function pingDatabase(pool: pg.Pool): Promise<boolean> {
  const result = await pool.query('select 1 as ok');
  return result.rowCount === 1;
}
