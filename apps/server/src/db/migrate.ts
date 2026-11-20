import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { loadConfig } from '../config.ts';
import { createPool } from './client.ts';

const config = loadConfig(process.env);
const pool = createPool(config.DATABASE_URL);
try {
  await migrate(drizzle(pool), {
    migrationsFolder: new URL('../../drizzle', import.meta.url).pathname,
  });
  console.log('migrations applied');
} finally {
  await pool.end();
}
