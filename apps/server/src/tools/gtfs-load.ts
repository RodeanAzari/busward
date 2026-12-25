// pnpm gtfs:load <zip>
// Validate and load a GTFS static zip into DATABASE_URL as a new feed version. The daily
// download-and-load (`pnpm gtfs:refresh`, §4.1) comes with the poller; this is for local use.

import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { FeedValidationError } from '@busward/gtfs/static';
import { systemClock } from '@busward/shared';
import { loadConfig } from '../config.ts';
import { sha256 } from '../feeds/capture.ts';
import { currentFeedVersion, loadStaticFeed } from '../feeds/static-loader.ts';
import { dbArchive } from '../feeds/static-refresh.ts';

const path = process.argv[2];
if (path === undefined) {
  console.error('usage: pnpm gtfs:load <zip>');
  process.exit(1);
}

const config = loadConfig(process.env);
const client = new pg.Client({
  connectionString: config.DATABASE_URL,
  connectionTimeoutMillis: 5_000,
  statement_timeout: 120_000,
});
await client.connect();
try {
  const started = performance.now();
  const zip = new Uint8Array(await readFile(path));
  // The planner builds timetables from the archived zip, so archive what is loaded.
  await dbArchive(client).put(sha256(zip), zip, {
    fetchedAt: systemClock().toString(),
    lastModified: null,
  });
  const result = await loadStaticFeed(client, zip, systemClock);
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  if (result.status === 'loaded') {
    console.log(
      `loaded "${result.feedVersion}" as version ${String(result.id)}: ${String(result.rows)} rows and ${String(result.shapes)} shapes in ${seconds} s`,
    );
    if (result.shapeProblems > 0) {
      console.warn(
        `shapes.txt rejected (${String(result.shapeProblems)} problems); loaded without shapes`,
      );
    }
  } else {
    console.log(`already loaded as version ${String(result.id)}`);
  }
  const current = await currentFeedVersion(client, systemClock);
  console.log(
    `in force today: ${current === null ? 'none (no loaded version covers today)' : current.feedVersion}`,
  );
} catch (err) {
  if (err instanceof FeedValidationError) {
    console.error(err.message);
    process.exitCode = 1;
  } else {
    throw err;
  }
} finally {
  await client.end();
}
