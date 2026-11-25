import { createHash } from 'node:crypto';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LTC_FEEDS, REALTIME_FEEDS, USER_AGENT, type RealtimeFeed } from './sources.ts';

// Saves raw LTC feed bytes for fixtures and replay (CLAUDE.md §5.6). Bytes are written exactly
// as received; nothing is decoded or rewritten here.

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export interface CaptureEntry {
  feed: RealtimeFeed | 'static';
  url: string;
  file: string;
  bytes: number;
  sha256: string;
  fetched_at: string;
  last_modified: string | null;
}

const TIMEOUT_MS = 30_000;

export function sha256(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Folder-safe UTC stamp, e.g. 2026-11-24T13-05-09Z. */
export function stamp(at: Date): string {
  return at
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replaceAll(':', '-');
}

async function download(
  fetcher: Fetcher,
  url: string,
): Promise<{ body: Uint8Array; lastModified: string | null }> {
  const res = await fetcher(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`GET ${url} failed: HTTP ${String(res.status)}`);
  const body = new Uint8Array(await res.arrayBuffer());
  if (body.byteLength === 0) throw new Error(`GET ${url} returned an empty body`);
  return { body, lastModified: res.headers.get('last-modified') };
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * One snapshot of the three real-time feeds into `<root>/rt/<stamp>/`, with a manifest.
 * All three are downloaded before anything is written, so a failed fetch leaves no partial
 * snapshot behind.
 */
export async function captureRealtime(
  fetcher: Fetcher,
  root: string,
  now: () => Date,
): Promise<CaptureEntry[]> {
  const dir = join(root, 'rt', stamp(now()));
  const downloads: { feed: RealtimeFeed; body: Uint8Array; entry: CaptureEntry }[] = [];
  for (const feed of REALTIME_FEEDS) {
    const url = LTC_FEEDS[feed];
    const { body, lastModified } = await download(fetcher, url);
    downloads.push({
      feed,
      body,
      entry: {
        feed,
        url,
        file: join(dir, `${feed}.pb`),
        bytes: body.byteLength,
        sha256: sha256(body),
        fetched_at: now().toISOString(),
        last_modified: lastModified,
      },
    });
  }
  await mkdir(dir, { recursive: true });
  for (const d of downloads) await writeFile(d.entry.file, d.body);
  const entries = downloads.map((d) => d.entry);
  await writeFile(join(dir, 'manifest.json'), JSON.stringify(entries, null, 2) + '\n');
  return entries;
}

/**
 * The static zip, archived as `<root>/static/<sha256>.zip`. The URL is replaced weeks before a
 * new schedule takes effect and old zips cannot be downloaded again (§4.1), so keep every one.
 * Returns `saved: false` when that exact zip is already archived.
 */
export async function captureStatic(
  fetcher: Fetcher,
  root: string,
  now: () => Date,
): Promise<{ entry: CaptureEntry; saved: boolean }> {
  const dir = join(root, 'static');
  await mkdir(dir, { recursive: true });
  const { body, lastModified } = await download(fetcher, LTC_FEEDS.static);
  const hash = sha256(body);
  const file = join(dir, `${hash}.zip`);
  const entry: CaptureEntry = {
    feed: 'static',
    url: LTC_FEEDS.static,
    file,
    bytes: body.byteLength,
    sha256: hash,
    fetched_at: now().toISOString(),
    last_modified: lastModified,
  };
  if (await exists(file)) return { entry, saved: false };
  await writeFile(file, body);
  await writeFile(join(dir, `${hash}.json`), JSON.stringify(entry, null, 2) + '\n');
  return { entry, saved: true };
}
