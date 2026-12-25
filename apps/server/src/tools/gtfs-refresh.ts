// pnpm gtfs:refresh
// Download the LTC static zip, archive it in data/captures/static/ and load it into
// DATABASE_URL if new. The scheduled 03:30 run (with a database-backed archive) comes with the
// job scheduler; this is the same refresh, run by hand.

import { resolve } from 'node:path';
import pg from 'pg';
import { systemClock } from '@busward/shared';
import { loadConfig } from '../config.ts';
import { pollerUserAgent, USER_AGENT } from '../feeds/sources.ts';
import { fileArchive, refreshStaticFeed } from '../feeds/static-refresh.ts';

const config = loadConfig(process.env);
const client = new pg.Client({
  connectionString: config.DATABASE_URL,
  connectionTimeoutMillis: 5_000,
  statement_timeout: 120_000,
});
await client.connect();
try {
  const result = await refreshStaticFeed({
    db: client,
    fetcher: fetch,
    archive: fileArchive(resolve(import.meta.dirname, '../../../../data/captures/static')),
    clock: systemClock,
    userAgent:
      config.POLLER_CONTACT === undefined ? USER_AGENT : pollerUserAgent(config.POLLER_CONTACT),
  });
  console.log(
    JSON.stringify(
      result.status === 'invalid'
        ? { ...result, problems: result.problems.slice(0, 2000) }
        : result,
    ),
  );
  if (result.status === 'invalid') process.exitCode = 1;
} finally {
  await client.end();
}
