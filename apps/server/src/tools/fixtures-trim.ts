// pnpm fixtures:trim --routes 02,13 --static <zip> --rt <snapshot dir> [--rt …] --out <dir>
// Cuts raw captures (data/captures/) down to a few routes for committed fixtures
// (DECISIONS.md 2026-11-24). Writes static.zip, rt/<stamp>/*.pb and SOURCE.json.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { trimRealtime, trimStaticZip } from '@busward/gtfs/trim';
import { sha256 } from '../feeds/capture.ts';
import { REALTIME_FEEDS } from '../feeds/sources.ts';

const { values } = parseArgs({
  options: {
    routes: { type: 'string' },
    static: { type: 'string' },
    rt: { type: 'string', multiple: true, default: [] },
    out: { type: 'string' },
  },
});

if (values.routes === undefined || values.static === undefined || values.out === undefined) {
  console.error('usage: --routes 02,13 --static <zip> --rt <dir> [--rt <dir>] --out <dir>');
  process.exit(1);
}

const routes = new Set(
  values.routes
    .split(',')
    .map((r) => r.trim())
    .filter((r) => r !== ''),
);
const out = resolve(values.out);
await mkdir(out, { recursive: true });

const rawZip = new Uint8Array(await readFile(values.static));
const trimmed = trimStaticZip(rawZip, routes);
await writeFile(join(out, 'static.zip'), trimmed.zip);
console.log(`static.zip: ${String(trimmed.zip.byteLength)} bytes`);

const snapshots = [];
for (const dir of values.rt) {
  const stampName = basename(resolve(dir));
  await mkdir(join(out, 'rt', stampName), { recursive: true });
  const feeds = [];
  for (const feed of REALTIME_FEEDS) {
    const raw = new Uint8Array(await readFile(join(dir, `${feed}.pb`)));
    const t = trimRealtime(raw, routes);
    await writeFile(join(out, 'rt', stampName, `${feed}.pb`), t.bytes);
    feeds.push({
      feed,
      source_sha256: sha256(raw),
      sha256: sha256(t.bytes),
      entities: { kept: t.kept, total: t.total },
    });
  }
  snapshots.push({ captured: stampName, feeds });
  console.log(
    `rt/${stampName}: ${feeds.map((f) => `${f.feed} ${String(f.entities.kept)}/${String(f.entities.total)}`).join(', ')}`,
  );
}

const source = {
  note: 'Cut from real LTC captures by pnpm fixtures:trim. Do not edit by hand; re-run the trim.',
  routes: [...routes].sort(),
  static: {
    source_sha256: sha256(rawZip),
    sha256: sha256(trimmed.zip),
    rows: trimmed.counts,
  },
  realtime: snapshots,
};
await writeFile(join(out, 'SOURCE.json'), JSON.stringify(source, null, 2) + '\n');
