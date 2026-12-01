// pnpm demo:generate
// Writes apps/mobile/src/demo/demo-data.json for the app's on-device demo mode (CLAUDE.md §12.1)
// by running the real server, planner and monitor over the fixture ltc/2026-11-30 (demo/generate.ts).
// Needs Postgres: it uses a scratch database "<TEST_DATABASE_URL>_0", dropped and recreated each
// run (the name must end in _test, as for the tests). Commit the file it writes.

import { writeFile } from 'node:fs/promises';
import { DEMO_DATA_FILE, generateDemo } from '../demo/generate.ts';
import { serializeDemo } from '../demo/serialize.ts';
import { freshTestPool } from '../db/test-db.ts';

const pool = await freshTestPool();
try {
  // The only real-clock read: when the file was made.
  const { data } = await generateDemo({ pool, generatedAt: Temporal.Now.instant() });
  const text = serializeDemo(data);
  await writeFile(DEMO_DATA_FILE, text);
  console.log(
    `wrote ${DEMO_DATA_FILE}: ${String(data.frames.length)} frames, ` +
      `${String(data.messages.length)} messages, ${String(Buffer.byteLength(text))} bytes`,
  );
  for (const m of data.messages) console.log(`${m.at} ${m.kind} | ${m.title} | ${m.body}`);
} finally {
  await pool.end();
}
