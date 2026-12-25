import type pg from 'pg';
import type { Clock } from '@busward/shared';

export interface ApiDeps {
  pool: pg.Pool;
  clock: Clock;
}

/** Run `fn` in one transaction on a dedicated client; rolls back and rethrows on error. */
export async function inTransaction<T>(
  pool: pg.Pool,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    try {
      await client.query('rollback');
    } catch (rollbackErr) {
      broken = true;
      throw new AggregateError([err, rollbackErr], 'transaction failed and rollback failed', {
        cause: rollbackErr,
      });
    }
    throw err;
  } finally {
    // A client whose rollback failed is in an unknown state: destroy it, don't reuse it.
    client.release(broken);
  }
}
