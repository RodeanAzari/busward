import { readFileSync } from 'node:fs';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FeedValidationError, MAX_SHAPES_BYTES } from '@busward/gtfs/static';
import { freshTestDb, testDatabaseUrl } from '../db/test-db.ts';
import {
  backfillShapes,
  currentFeedVersion,
  listFeedVersions,
  loadStaticFeed,
  type Db,
} from './static-loader.ts';
import { dbArchive } from './static-refresh.ts';
import { sha256 } from './capture.ts';

// Real LTC feed for routes 02 and 13, in force 2026-11-29 to 2027-02-06.
const FIXTURE = new Uint8Array(
  readFileSync(new URL('../../../../data/fixtures/ltc/2026-11-24/static.zip', import.meta.url)),
);

/** The fixture with one file's text changed (for a second version or a broken feed). */
function edited(name: string, edit: (text: string) => string): Uint8Array {
  const files = unzipSync(FIXTURE);
  const bytes = files[name];
  if (bytes === undefined) throw new Error(`fixture has no ${name}`);
  return zipSync({ ...files, [name]: strToU8(edit(strFromU8(bytes))) });
}

// Each load of the fixture takes ~3.5 s against local Postgres; some tests load twice.
const DB_TEST_TIMEOUT_MS = 30_000;

const at = (iso: string) => () => Temporal.Instant.from(iso);
const loadClock = at('2026-11-25T08:30:00Z');

async function count(db: Db, table: string): Promise<number> {
  const res = await db.query<{ n: string }>(`select count(*)::text as n from ${table}`);
  return Number(res.rows[0]?.n);
}
const TABLES = ['routes', 'stops', 'trips', 'stop_times', 'calendar', 'calendar_dates', 'shapes'];
async function counts(db: Db): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of ['feed_versions', ...TABLES]) out[t] = await count(db, t);
  return out;
}

describe.skipIf(testDatabaseUrl === undefined)(
  'loadStaticFeed (Postgres)',
  { timeout: DB_TEST_TIMEOUT_MS },
  () => {
    let db: pg.Client;
    beforeAll(async () => {
      db = await freshTestDb();
    });
    afterAll(async () => {
      // db is unset if beforeAll could not connect; let that error be the one reported.
      await (db as pg.Client | undefined)?.end();
    });
    beforeEach(async () => {
      await db.query('truncate feed_versions, static_feed_archive cascade');
    });

    it('loads every row of a real feed under a new version', async () => {
      const result = await loadStaticFeed(db, FIXTURE, loadClock);
      expect(result).toMatchObject({ status: 'loaded', feedVersion: '2026 November_20261111' });
      expect(await counts(db)).toEqual({
        feed_versions: 1,
        routes: 2,
        stops: 287,
        trips: 1565,
        stop_times: 82413,
        calendar: 12,
        calendar_dates: 137,
        shapes: 27,
      });
      const versions = await listFeedVersions(db);
      expect(
        versions.map((v) => [
          v.feedVersion,
          v.start.toString(),
          v.end.toString(),
          v.loadedAt.toString(),
        ]),
      ).toEqual([['2026 November_20261111', '2026-11-29', '2027-02-06', '2026-11-25T08:30:00Z']]);
    });

    it('stores padded and past-midnight times as seconds, with pickup and drop-off rules', async () => {
      await loadStaticFeed(db, FIXTURE, loadClock);
      const res = await db.query(
        `select trip_id, stop_sequence, stop_id, arrival_secs, departure_secs, pickup_type, drop_off_type
         from stop_times where (trip_id, stop_sequence) in (('2314124', 1), ('2314162', 4)) order by trip_id`,
      );
      expect(res.rows).toEqual([
        {
          trip_id: '2314124',
          stop_sequence: 1,
          stop_id: 'MARCTRAF',
          arrival_secs: 21360,
          departure_secs: 21368,
          pickup_type: 0,
          drop_off_type: 1,
        },
        {
          trip_id: '2314162',
          stop_sequence: 4,
          stop_id: 'WESTSAR2',
          arrival_secs: 86460,
          departure_secs: 86460,
          pickup_type: 0,
          drop_off_type: 0,
        },
      ]);
    });

    it('does not load the same bytes twice', async () => {
      const first = await loadStaticFeed(db, FIXTURE, loadClock);
      const before = await counts(db);
      const second = await loadStaticFeed(db, FIXTURE, at('2026-11-26T08:30:00Z'));
      expect(second).toEqual({ status: 'already_loaded', id: first.id });
      expect(await counts(db)).toEqual(before);
    });

    it('rejects a bad feed and leaves the version already loaded untouched', async () => {
      await loadStaticFeed(db, FIXTURE, loadClock);
      const before = await counts(db);
      const broken = edited('stop_times.txt', (t) =>
        t.replace('2314124, 5:56:00', '2314124,5:6:00'),
      );
      await expect(loadStaticFeed(db, broken, loadClock)).rejects.toBeInstanceOf(
        FeedValidationError,
      );
      expect(await counts(db)).toEqual(before);
    });

    it('writes nothing if the database fails part-way through', async () => {
      const failing: Db = {
        query: ((text: unknown, values?: unknown) => {
          if (typeof text === 'string' && text.startsWith('insert into stop_times')) {
            return Promise.reject(new Error('simulated: connection lost'));
          }
          return db.query(text as string, values as unknown[]);
        }) as Db['query'],
      };
      await expect(loadStaticFeed(failing, FIXTURE, loadClock)).rejects.toThrow(/simulated/);
      expect(Object.values(await counts(db)).every((n) => n === 0)).toBe(true);
    });

    it('stores each shape as one row with its points in shape_pt_sequence order', async () => {
      const { id } = await loadStaticFeed(db, FIXTURE, loadClock);
      const res = await db.query<{ lats: number[]; lons: number[] }>(
        'select lats, lons from shapes where feed_version_id = $1 and shape_id = $2',
        [id, '78068'],
      );
      const row = res.rows[0];
      expect(row?.lats).toHaveLength(53);
      expect(row?.lons).toHaveLength(53);
      expect([row?.lats[0], row?.lons[0]]).toEqual([43.003109, -81.173769]);
      expect([row?.lats[52], row?.lons[52]]).toEqual([43.00881, -81.158339]);
      const total = await db.query<{ n: string }>(
        'select sum(cardinality(lats))::text as n from shapes',
      );
      expect(total.rows[0]?.n).toBe('7335');
    });

    it('loads a feed with a malformed shapes.txt, without shapes (the map must not hold back alerts)', async () => {
      const broken = edited('shapes.txt', (t) =>
        t.replace('78068,43.003109,-81.173769,1', '78068,143.003109,-81.173769,1'),
      );
      const result = await loadStaticFeed(db, broken, loadClock);
      expect(result).toMatchObject({ status: 'loaded', shapes: 0, shapeProblems: 1 });
      expect(await counts(db)).toMatchObject({
        feed_versions: 1,
        trips: 1565,
        stop_times: 82413,
        shapes: 0,
      });
    });

    it('loads a feed whose shapes.txt passes the size cap, without shapes', async () => {
      const files = unzipSync(FIXTURE);
      const big = strToU8(
        'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n'.padEnd(MAX_SHAPES_BYTES + 1, ' '),
      );
      const oversized = zipSync({ ...files, 'shapes.txt': big });
      const result = await loadStaticFeed(db, oversized, loadClock);
      expect(result).toMatchObject({ status: 'loaded', shapes: 0, shapeProblems: 1 });
      expect(await counts(db)).toMatchObject({ trips: 1565, stop_times: 82413, shapes: 0 });
    });

    it('a good feed reports its shapes and no shape problems', async () => {
      expect(await loadStaticFeed(db, FIXTURE, loadClock)).toMatchObject({
        shapes: 27,
        shapeProblems: 0,
      });
    });

    it('backfill skips a version whose archived shapes.txt is bad and fills the rest', async () => {
      const bad = edited('shapes.txt', (t) => t.replace('78068,43.003109,-81.173769,1', 'x,y,z,1'));
      const badFeed = await loadStaticFeed(db, bad, loadClock);
      const next = edited('feed_info.txt', (t) =>
        t.replace('20261129,20270206,2026 November_20261111', '20270207,20270430,2027 Winter'),
      );
      const good = await loadStaticFeed(db, next, loadClock);
      for (const zip of [bad, next]) {
        await dbArchive(db).put(sha256(zip), zip, {
          fetchedAt: '2026-11-25T08:30:00Z',
          lastModified: null,
        });
      }
      await db.query('delete from shapes');
      expect(await backfillShapes(db)).toEqual({
        filled: [good.id],
        notArchived: [],
        rejected: [badFeed.id],
      });
      expect(await count(db, 'shapes')).toBe(27);
    });

    it('backfills shapes for a version loaded before the table existed, from its archive', async () => {
      const archived = await loadStaticFeed(db, FIXTURE, loadClock);
      await dbArchive(db).put(sha256(FIXTURE), FIXTURE, {
        fetchedAt: '2026-11-25T08:30:00Z',
        lastModified: null,
      });
      const next = edited('feed_info.txt', (t) =>
        t.replace('20261129,20270206,2026 November_20261111', '20270207,20270430,2027 Winter'),
      );
      const unarchived = await loadStaticFeed(db, next, loadClock);
      await db.query('delete from shapes');

      expect(await backfillShapes(db)).toEqual({
        filled: [archived.id],
        notArchived: [unarchived.id],
        rejected: [],
      });
      const per = await db.query<{ id: number; n: string }>(
        `select feed_version_id as id, count(*)::text as n from shapes group by 1`,
      );
      expect(per.rows).toEqual([{ id: archived.id, n: '27' }]);
      // Nothing left to fill: a second run changes nothing.
      expect(await backfillShapes(db)).toEqual({
        filled: [],
        notArchived: [unarchived.id],
        rejected: [],
      });
      expect(await count(db, 'shapes')).toBe(27);
    });

    it('loads a second version alongside the first, and deleting one removes only its rows', async () => {
      const a = await loadStaticFeed(db, FIXTURE, loadClock);
      const next = edited('feed_info.txt', (t) =>
        t.replace('20261129,20270206,2026 November_20261111', '20270207,20270430,2027 Winter'),
      );
      const b = await loadStaticFeed(db, next, at('2027-01-20T08:30:00Z'));
      expect(b.status).toBe('loaded');
      expect(await count(db, 'stop_times')).toBe(2 * 82413);
      await db.query('delete from feed_versions where id = $1', [a.id]);
      expect(await counts(db)).toMatchObject({
        feed_versions: 1,
        stop_times: 82413,
        routes: 2,
        shapes: 27,
      });
    });
  },
);

describe.skipIf(testDatabaseUrl === undefined)(
  'currentFeedVersion (Postgres)',
  { timeout: DB_TEST_TIMEOUT_MS },
  () => {
    let db: pg.Client;
    beforeAll(async () => {
      db = await freshTestDb();
    });
    afterAll(async () => {
      // db is unset if beforeAll could not connect; let that error be the one reported.
      await (db as pg.Client | undefined)?.end();
    });
    beforeEach(async () => {
      await db.query('truncate feed_versions cascade');
    });

    it('is null before the only loaded schedule starts, then that schedule from its first day', async () => {
      await loadStaticFeed(db, FIXTURE, loadClock);
      expect(await currentFeedVersion(db, at('2026-11-25T15:00:00Z'))).toBeNull();
      // 2026-11-29T04:59Z is still 23:59 on the 28th in Toronto; the switch is at local midnight.
      expect(await currentFeedVersion(db, at('2026-11-29T04:59:00Z'))).toBeNull();
      expect((await currentFeedVersion(db, at('2026-11-29T05:00:00Z')))?.feedVersion).toBe(
        '2026 November_20261111',
      );
    });

    it('prefers a correction loaded later for the same dates', async () => {
      await loadStaticFeed(db, FIXTURE, loadClock);
      const fix = edited('feed_info.txt', (t) =>
        t.replace('2026 November_20261111', '2026 November_20261127'),
      );
      await loadStaticFeed(db, fix, at('2026-11-27T08:30:00Z'));
      expect((await currentFeedVersion(db, at('2026-12-01T15:00:00Z')))?.feedVersion).toBe(
        '2026 November_20261127',
      );
    });
  },
);
