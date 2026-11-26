// Integration-test database helper. Tests using it skip locally when TEST_DATABASE_URL is not
// set (no Docker), but CI always sets it, and a missing value in CI is an error, not a skip.

import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

export const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (testDatabaseUrl === undefined && process.env.CI !== undefined) {
  throw new Error('TEST_DATABASE_URL must be set in CI; database tests would otherwise be skipped');
}

/** Connect to the test database, wipe it and apply every migration. */
export async function freshTestDb(): Promise<pg.Client> {
  if (testDatabaseUrl === undefined) throw new Error('TEST_DATABASE_URL is not set');
  const name = new URL(testDatabaseUrl).pathname.slice(1);
  if (!name.endsWith('_test')) {
    throw new Error(`refusing to wipe database "${name}": test database names must end in _test`);
  }
  const client = new pg.Client({
    connectionString: testDatabaseUrl,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 120_000,
  });
  try {
    await client.connect();
  } catch (err) {
    throw new Error('cannot reach the test database: is Postgres running? (pnpm db:up)', {
      cause: err,
    });
  }
  await client.query('drop schema if exists public cascade');
  await client.query('drop schema if exists drizzle cascade');
  await client.query('create schema public');
  await migrate(drizzle(client), {
    migrationsFolder: new URL('../../drizzle', import.meta.url).pathname,
  });
  return client;
}
