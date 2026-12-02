// pnpm rt:capture [--snapshots N] [--no-static]
// Saves real LTC feeds into data/captures/ (gitignored). Snapshots are taken 30 s apart; a failed
// snapshot is skipped, and five failures in a row stop the run.

import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { captureRealtime, captureSeries, captureStatic } from '../feeds/capture.ts';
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

const { saved, failed } = await captureSeries(
  snapshots,
  () => captureRealtime(fetch, root, now),
  () => sleep(MIN_POLL_INTERVAL_MS),
  (i, r) => {
    const n = `${String(i)}/${String(snapshots)}`;
    if (r.ok)
      console.log(`rt ${n}: ${r.entries.map((e) => `${e.feed} ${String(e.bytes)}`).join(', ')}`);
    else console.error(`rt ${n}: skipped, ${r.error.message}`);
  },
);
console.log(`saved ${String(saved)} snapshots, ${String(failed)} failed`);
