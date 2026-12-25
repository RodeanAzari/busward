import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { freshTestDb, testDatabaseUrl } from '../db/test-db.ts';
import { MAX_UNCOMPRESSED_BYTES } from '@busward/gtfs/static';
import { sha256, type Fetcher } from './capture.ts';
import { BodyTooLargeError } from './read-capped.ts';
import { LTC_FEEDS } from './sources.ts';
import {
  dbArchive,
  fileArchive,
  refreshStaticFeed,
  type FeedArchive,
  type RefreshDeps,
} from './static-refresh.ts';
import { listFeedVersions } from './static-loader.ts';

// Real LTC feed (routes 02, 13), in force 2026-11-29 to 2027-02-06.
const ZIP = new Uint8Array(
  readFileSync(new URL('../../../../data/fixtures/ltc/2026-11-24/static.zip', import.meta.url)),
);
const BROKEN = (() => {
  const files = unzipSync(ZIP);
  const st = files['stop_times.txt'];
  if (st === undefined) throw new Error('fixture has no stop_times.txt');
  return zipSync({
    ...files,
    'stop_times.txt': strToU8(strFromU8(st).replace('2314124, 5:56:00', '2314124,5:6:00')),
  });
})();

const at = (iso: string) => () => Temporal.Instant.from(iso);
const serving = (body: Uint8Array | number): { fetcher: Fetcher; urls: string[] } => {
  const urls: string[] = [];
  return {
    urls,
    fetcher: (url) => {
      urls.push(url);
      return Promise.resolve(
        typeof body === 'number'
          ? new Response('no', { status: body })
          : new Response(body, { headers: { 'last-modified': 'Thu, 12 Nov 2026 15:00:00 GMT' } }),
      );
    },
  };
};

/** In-memory archive that records puts; can be told to fail. */
function memoryArchive(fail = false) {
  const stored = new Map<string, Uint8Array>();
  const archive: FeedArchive = {
    has: (h) => Promise.resolve(stored.has(h)),
    put: (h, zip) => {
      if (fail) return Promise.reject(new Error('simulated: disk full'));
      stored.set(h, zip);
      return Promise.resolve();
    },
  };
  return { archive, stored };
}

describe.skipIf(testDatabaseUrl === undefined)(
  'refreshStaticFeed (Postgres)',
  { timeout: 30_000 },
  () => {
    let db: pg.Client;
    beforeAll(async () => {
      db = await freshTestDb();
    });
    afterAll(async () => {
      await (db as pg.Client | undefined)?.end();
    });
    beforeEach(async () => {
      await db.query('truncate feed_versions cascade');
    });

    const deps = (over: Partial<RefreshDeps>): RefreshDeps => ({
      db,
      fetcher: serving(ZIP).fetcher,
      archive: memoryArchive().archive,
      clock: at('2026-11-25T08:30:00Z'),
      userAgent: 'Busward-test',
      ...over,
    });

    it('archives and loads a new feed; the version in force today does not change before it starts', async () => {
      const { archive, stored } = memoryArchive();
      const { fetcher, urls } = serving(ZIP);
      const r = await refreshStaticFeed(deps({ archive, fetcher }));
      expect(r).toEqual({
        status: 'loaded',
        sha256: sha256(ZIP),
        feedVersion: '2026 November_20261111',
        activeVersionChanged: false,
        shapeProblems: 0,
      });
      expect(urls).toEqual([LTC_FEEDS.static]);
      expect([...stored.keys()]).toEqual([sha256(ZIP)]);
    });

    it('reports a change of the version in force when the new feed covers today', async () => {
      const r = await refreshStaticFeed(deps({ clock: at('2026-12-01T08:30:00Z') }));
      expect(r).toMatchObject({ status: 'loaded', activeVersionChanged: true });
    });

    it('the same zip the next day is unchanged and not archived twice', async () => {
      const { archive, stored } = memoryArchive();
      await refreshStaticFeed(deps({ archive }));
      let puts = 0;
      const counting: FeedArchive = {
        has: (h) => archive.has(h),
        put: (...a) => (puts++, archive.put(...a)),
      };
      const r = await refreshStaticFeed(
        deps({ archive: counting, clock: at('2026-11-26T08:30:00Z') }),
      );
      expect(r).toEqual({ status: 'unchanged', sha256: sha256(ZIP) });
      expect(puts).toBe(0);
      expect(stored.size).toBe(1);
    });

    it('a feed that fails validation is archived but not loaded; the loaded version stays', async () => {
      await refreshStaticFeed(deps({}));
      const { archive, stored } = memoryArchive();
      const r = await refreshStaticFeed(deps({ archive, fetcher: serving(BROKEN).fetcher }));
      expect(r.status).toBe('invalid');
      expect(stored.has(sha256(BROKEN))).toBe(true);
      expect((await listFeedVersions(db)).map((v) => v.feedVersion)).toEqual([
        '2026 November_20261111',
      ]);
    });

    it('a zip that would unpack past the cap is refused like an invalid feed; the loaded version stays', async () => {
      await refreshStaticFeed(deps({}));
      // A small zip whose header claims stop_times.txt unpacks past the cap (a zip bomb).
      const bomb = ZIP.slice();
      const dv = new DataView(bomb.buffer);
      let patched = false;
      for (let i = 0; i + 46 <= bomb.length; i++) {
        if (dv.getUint32(i, true) !== 0x02014b50) continue;
        const name = strFromU8(bomb.subarray(i + 46, i + 46 + dv.getUint16(i + 28, true)));
        if (name === 'stop_times.txt') {
          dv.setUint32(i + 24, MAX_UNCOMPRESSED_BYTES + 1, true);
          patched = true;
        }
      }
      expect(patched).toBe(true);
      const r = await refreshStaticFeed(deps({ fetcher: serving(bomb).fetcher }));
      expect(r).toMatchObject({ status: 'invalid', sha256: sha256(bomb) });
      expect(r.status === 'invalid' && r.problems).toMatch(/unpacks to more than/);
      expect((await listFeedVersions(db)).map((v) => v.feedVersion)).toEqual([
        '2026 November_20261111',
      ]);
    });

    it('a download over the compressed cap throws and archives nothing, even with no content-length', async () => {
      const { archive, stored } = memoryArchive();
      const huge: Fetcher = () =>
        Promise.resolve(
          new Response(
            new ReadableStream<Uint8Array>({
              pull: (c) => {
                c.enqueue(new Uint8Array(1024 * 1024));
              },
            }),
          ),
        );
      await expect(refreshStaticFeed(deps({ archive, fetcher: huge }))).rejects.toThrow(
        BodyTooLargeError,
      );
      expect(stored.size).toBe(0);
    });

    it('the Postgres archive keeps the exact bytes, once, with their metadata', async () => {
      await db.query('truncate static_feed_archive');
      const archive = dbArchive(db);
      const r = await refreshStaticFeed(deps({ archive }));
      expect(await archive.has(r.sha256)).toBe(true);
      await archive.put(r.sha256, ZIP, { fetchedAt: '2026-11-26T08:30:00Z', lastModified: null });
      const rows = await db.query<{ zip: Buffer; fetched_at: string; last_modified: string }>(
        'select zip, fetched_at::text, last_modified from static_feed_archive',
      );
      expect(rows.rows).toHaveLength(1);
      expect(sha256(new Uint8Array(rows.rows[0]?.zip ?? []))).toBe(sha256(ZIP));
      expect(rows.rows[0]?.last_modified).toBe('Thu, 12 Nov 2026 15:00:00 GMT');
    });

    it('archives before loading: if the archive fails, nothing is loaded', async () => {
      await expect(
        refreshStaticFeed(deps({ archive: memoryArchive(true).archive })),
      ).rejects.toThrow(/disk full/);
      expect(await listFeedVersions(db)).toEqual([]);
    });

    it('an HTTP error or empty body throws and archives nothing', async () => {
      for (const body of [503, new Uint8Array()]) {
        const { archive, stored } = memoryArchive();
        await expect(
          refreshStaticFeed(deps({ archive, fetcher: serving(body).fetcher })),
        ).rejects.toThrow();
        expect(stored.size).toBe(0);
      }
      expect(await listFeedVersions(db)).toEqual([]);
    });
  },
);

describe('fileArchive', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'busward-archive-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('stores the zip and its metadata by hash, with no partial file left behind', async () => {
    const a = fileArchive(join(dir, 'static'));
    const h = sha256(ZIP);
    expect(await a.has(h)).toBe(false);
    await a.put(h, ZIP, { fetchedAt: '2026-11-25T08:30:00Z', lastModified: null });
    expect(await a.has(h)).toBe(true);
    expect((await readdir(join(dir, 'static'))).sort()).toEqual([`${h}.json`, `${h}.zip`]);
    expect(sha256(new Uint8Array(readFileSync(join(dir, 'static', `${h}.zip`))))).toBe(h);
  });
});
