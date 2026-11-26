// Integration-test database helper. Tests using it skip locally when TEST_DATABASE_URL is not
// set (no Docker), but CI always sets it, and a missing value in CI is an error, not a skip.

import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

export const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (testDatabaseUrl === undefined && process.env.CI !== undefined) {
  throw new Error('TEST_DATABASE_URL must be set in CI; database tests would otherwise be skipped');
}

const MIGRATIONS = new URL('../../drizzle', import.meta.url).pathname;

/**
 * A fresh database for this vitest worker, with every migration applied. Test files run in
 * parallel, so each worker gets its own database (`<name>_<worker id>`), dropped and recreated
 * here; the base database in TEST_DATABASE_URL is only used to run the create.
 */
export async function freshTestDb(): Promise<pg.Client> {
  const client = new pg.Client({
    connectionString: await createWorkerDb(),
    connectionTimeoutMillis: 5_000,
    statement_timeout: 120_000,
  });
  await client.connect();
  await migrate(drizzle(client), { migrationsFolder: MIGRATIONS });
  return client;
}

/** As freshTestDb, but a pool, for code that checks out clients (transactions). */
export async function freshTestPool(): Promise<pg.Pool> {
  const pool = new pg.Pool({
    connectionString: await createWorkerDb(),
    max: 4,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 120_000,
  });
  await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS });
  return pool;
}

/** Drop and recreate this worker's database; returns its URL. */
async function createWorkerDb(): Promise<string> {
  if (testDatabaseUrl === undefined) throw new Error('TEST_DATABASE_URL is not set');
  const base = new URL(testDatabaseUrl);
  const baseName = base.pathname.slice(1);
  if (!/^[a-z0-9_]+_test$/.test(baseName)) {
    throw new Error(
      `refusing to use database "${baseName}": test database names must end in _test`,
    );
  }
  const worker = process.env.VITEST_POOL_ID ?? '0';
  if (!/^\d+$/.test(worker)) throw new Error(`unexpected VITEST_POOL_ID "${worker}"`);
  const name = `${baseName}_${worker}`;

  const admin = new pg.Client({
    connectionString: testDatabaseUrl,
    connectionTimeoutMillis: 5_000,
  });
  try {
    await admin.connect();
  } catch (err) {
    throw new Error('cannot reach the test database: is Postgres running? (pnpm db:up)', {
      cause: err,
    });
  }
  try {
    // Names are checked above to be [a-z0-9_] only; identifiers cannot be parameters.
    await admin.query(`drop database if exists ${name} with (force)`);
    await admin.query(`create database ${name}`);
  } finally {
    await admin.end();
  }

  const url = new URL(testDatabaseUrl);
  url.pathname = `/${name}`;
  return url.toString();
}
