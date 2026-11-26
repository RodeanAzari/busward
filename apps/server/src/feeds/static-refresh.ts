// Daily static feed refresh (CLAUDE.md §4.1, §5.5): download the LTC zip, archive it before
// anything else (once LTC replaces it, it cannot be downloaded again), then load it as a new
// version if it is new. A feed that fails validation is archived but not loaded; the versions
// already loaded stay as they are. Scheduling (03:30 Toronto) is wired separately.

import { access, mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FeedValidationError } from '@bustle/gtfs/static';
import type { Clock } from '@bustle/shared';
import type { Db } from '../db/insert-rows.ts';
import { sha256, type Fetcher } from './capture.ts';
import { LTC_FEEDS } from './sources.ts';
import { currentFeedVersion, loadStaticFeed } from './static-loader.ts';

const TIMEOUT_MS = 120_000;
/** The full LTC zip is ~5 MB; refuse anything absurd rather than buffer it. */
const MAX_BYTES = 100 * 1024 * 1024;

/** Durable store of every zip ever fetched, keyed by sha256. */
export interface FeedArchive {
  has(hash: string): Promise<boolean>;
  put(
    hash: string,
    zip: Uint8Array,
    meta: { fetchedAt: string; lastModified: string | null },
  ): Promise<void>;
}

export interface RefreshDeps {
  db: Db;
  fetcher: Fetcher;
  archive: FeedArchive;
  clock: Clock;
  userAgent: string;
}

export type RefreshResult =
  | { status: 'loaded'; sha256: string; feedVersion: string; activeVersionChanged: boolean }
  | { status: 'unchanged'; sha256: string }
  | { status: 'invalid'; sha256: string; problems: string };

/**
 * One refresh. Throws on download or database errors (the caller logs and alerts); returns
 * `invalid` for a feed that fails validation, which also needs an ops alert.
 */
export async function refreshStaticFeed(deps: RefreshDeps): Promise<RefreshResult> {
  const res = await deps.fetcher(LTC_FEEDS.static, {
    headers: { 'User-Agent': deps.userAgent },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`static feed download failed: HTTP ${String(res.status)}`);
  const declared = Number(res.headers.get('content-length') ?? '0');
  if (declared > MAX_BYTES) throw new Error(`static feed too large: ${String(declared)} bytes`);
  const zip = new Uint8Array(await res.arrayBuffer());
  if (zip.byteLength === 0) throw new Error('static feed download was empty');
  if (zip.byteLength > MAX_BYTES)
    throw new Error(`static feed too large: ${String(zip.byteLength)} bytes`);

  const hash = sha256(zip);
  if (!(await deps.archive.has(hash))) {
    await deps.archive.put(hash, zip, {
      fetchedAt: deps.clock().toString(),
      lastModified: res.headers.get('last-modified'),
    });
  }

  const before = await currentFeedVersion(deps.db, deps.clock);
  let loaded;
  try {
    loaded = await loadStaticFeed(deps.db, zip, deps.clock);
  } catch (err) {
    if (err instanceof FeedValidationError) {
      return { status: 'invalid', sha256: hash, problems: err.message };
    }
    throw err;
  }
  if (loaded.status === 'already_loaded') return { status: 'unchanged', sha256: hash };

  const after = await currentFeedVersion(deps.db, deps.clock);
  return {
    status: 'loaded',
    sha256: hash,
    feedVersion: loaded.feedVersion,
    // §4.1: when the version in force changes, every future commute must be re-planned.
    activeVersionChanged: before?.id !== after?.id,
  };
}

/** Archive in a directory as `<sha256>.zip` + `<sha256>.json` (the `rt:capture` layout). */
export function fileArchive(dir: string): FeedArchive {
  const path = (hash: string, ext: string) => join(dir, `${hash}.${ext}`);
  return {
    async has(hash) {
      try {
        await access(path(hash, 'zip'));
        return true;
      } catch {
        return false;
      }
    },
    async put(hash, zip, meta) {
      await mkdir(dir, { recursive: true });
      // Write the zip under a temporary name first so a crash never leaves a partial archive.
      const tmp = path(hash, 'zip.partial');
      await writeFile(tmp, zip);
      await rename(tmp, path(hash, 'zip'));
      await writeFile(
        path(hash, 'json'),
        JSON.stringify({ sha256: hash, bytes: zip.byteLength, ...meta }, null, 2) + '\n',
      );
    },
  };
}

/** Archive in Postgres (production): survives container restarts and is in the backups. */
export function dbArchive(db: Db): FeedArchive {
  return {
    async has(hash) {
      const r = await db.query('select 1 from static_feed_archive where sha256 = $1', [hash]);
      return r.rows.length > 0;
    },
    async put(hash, zip, meta) {
      await db.query(
        `insert into static_feed_archive (sha256, zip, fetched_at, last_modified)
         values ($1, $2, $3, $4) on conflict (sha256) do nothing`,
        [hash, Buffer.from(zip), meta.fetchedAt, meta.lastModified],
      );
    },
  };
}
