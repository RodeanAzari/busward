// pnpm rt:capture [--snapshots N] [--no-static]
// Saves real LTC feeds into data/captures/ (gitignored). Snapshots are taken 30 s apart.

import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { captureRealtime, captureStatic } from '../feeds/capture.ts';
import { MIN_POLL_INTERVAL_MS } from '../feeds/sources.ts';

const { values } = parseArgs({
  options: {
    snapshots: { type: 'string', default: '1' },
    'no-static': { type: 'boolean', default: false },
  },
});

const snapshots = Number(values.snapshots);
if (!Number.isInteger(snapshots) || snapshots < 1 || snapshots > 240) {
  console.error('--snapshots must be a whole number from 1 to 240');
  process.exit(1);
}

const root = resolve(import.meta.dirname, '../../../../data/captures');
const now = () => new Date();

if (!values['no-static']) {
  const { entry, saved } = await captureStatic(fetch, root, now);
  console.log(
    `static: ${saved ? 'saved' : 'already archived'} ${entry.file} (${String(entry.bytes)} bytes)`,
  );
}

for (let i = 1; i <= snapshots; i++) {
  if (i > 1) await sleep(MIN_POLL_INTERVAL_MS);
  const entries = await captureRealtime(fetch, root, now);
  const sizes = entries.map((e) => `${e.feed} ${String(e.bytes)}`).join(', ');
  console.log(`rt ${String(i)}/${String(snapshots)}: ${sizes}`);
}
