import { readdirSync, readFileSync } from 'node:fs';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { decodeTripUpdates, type TripUpdatesFeed } from '@busward/gtfs/rt';
import type { Db } from '../db/insert-rows.ts';
import { freshTestDb, testDatabaseUrl } from '../db/test-db.ts';
import { createFeedLogger } from './feed-logger.ts';
import { loadStaticFeed } from './static-loader.ts';

// 10 real snapshots 30 s apart, routes 02, 04, 10, 17, service date 2026-11-25.
const ROOT = new URL('../../../../data/fixtures/ltc/2026-11-25/', import.meta.url);
const FEEDS: TripUpdatesFeed[] = readdirSync(new URL('rt/', ROOT))
  .sort()
  .map((s) =>
    decodeTripUpdates(new Uint8Array(readFileSync(new URL(`rt/${s}/tripUpdates.pb`, ROOT)))),
  );
const STATIC = new Uint8Array(readFileSync(new URL('static.zip', ROOT)));

const quiet = { info: () => undefined, warn: () => undefined };

async function rowCount(db: Db): Promise<number> {
  const r = await db.query<{ n: string }>('select count(*)::text as n from rt_observations');
  return Number(r.rows[0]?.n);
}

async function runAll(db: Db, feeds = FEEDS) {
  const logger = createFeedLogger(db, quiet);
  for (const f of feeds) await logger.onTripUpdates(f);
  return logger;
}

describe.skipIf(testDatabaseUrl === undefined)(
  'feed logger (Postgres)',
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
      await db.query('truncate rt_observations, feed_versions cascade');
    });

    it('stores the known stop, with no scheduled time or delay when no version is in force', async () => {
      await runAll(db);
      const r = await db.query(
        `select service_date::text, route_id, direction_id, stop_id, scheduled_departure_secs,
              observed_departure_ts = '2026-11-26T00:33:33Z' as observed_ok, delay_secs,
              was_canceled, was_skipped, feed_version_id
         from rt_observations where trip_id = '2385833' and stop_sequence = 7`,
      );
      expect(r.rows).toEqual([
        {
          service_date: '2026-11-25',
          route_id: '02',
          direction_id: null,
          stop_id: 'CARLCAPR',
          // LTC said 19:32:30 (delay 63 s), but with no timetable in force there is nothing to
          // check that against (DECISIONS.md 2026-12-01).
          scheduled_departure_secs: null,
          observed_ok: true,
          delay_secs: null,
          was_canceled: false,
          was_skipped: false,
          // The only loadable schedule starts 2026-11-29; nothing was in force on the 25th.
          feed_version_id: null,
        },
      ]);
      expect(await rowCount(db)).toBeGreaterThan(50);
    });

    it('records the static version in force on the service date when one is loaded', async () => {
      const files = unzipSync(STATIC);
      const info = files['feed_info.txt'];
      if (info === undefined) throw new Error('fixture has no feed_info.txt');
      const covering = zipSync({
        ...files,
        'feed_info.txt': strToU8(strFromU8(info).replace('20261129,', '20261101,')),
      });
      const loaded = await loadStaticFeed(db, covering, () =>
        Temporal.Instant.from('2026-11-20T08:30:00Z'),
      );
      await runAll(db);
      const r = await db.query<{ v: number | null }>(
        'select distinct feed_version_id as v from rt_observations',
      );
      expect(r.rows).toEqual([{ v: loaded.id }]);
      // The live trips belong to the older schedule (trip IDs renumbered), so none is in this
      // version's timetable: no row gets a scheduled time or delay.
      const timed = await db.query<{ n: string }>(
        `select count(*)::text as n from rt_observations
          where scheduled_departure_secs is not null or delay_secs is not null`,
      );
      expect(timed.rows).toEqual([{ n: '0' }]);
    });

    it('a restart that sees the same snapshots again writes no duplicate rows', async () => {
      await runAll(db);
      const first = await rowCount(db);
      await runAll(db);
      expect(await rowCount(db)).toBe(first);
    });

    it('keeps observations when a write fails and writes them on the next poll', async () => {
      const all = await runAll(db);
      const expected = await rowCount(db);
      expect(all.pending).toBe(0);
      await db.query('truncate rt_observations');

      let failing = true;
      const flaky: Db = {
        query: ((text: unknown, values?: unknown) => {
          if (
            failing &&
            typeof text === 'string' &&
            text.startsWith('insert into rt_observations')
          ) {
            return Promise.reject(new Error('simulated: database down'));
          }
          return db.query(text as string, values as unknown[]);
        }) as Db['query'],
      };
      const logger = createFeedLogger(flaky, quiet);
      let failures = 0;
      for (const f of FEEDS.slice(0, -1)) {
        // The first snapshot has nothing to write yet; every later one fails.
        await logger.onTripUpdates(f).catch(() => failures++);
      }
      expect(failures).toBe(FEEDS.length - 2);
      expect(logger.pending).toBeGreaterThan(0);
      failing = false;
      const lastFeed = FEEDS.at(-1);
      if (lastFeed === undefined) throw new Error('no feeds');
      await logger.onTripUpdates(lastFeed);
      expect(logger.pending).toBe(0);
      expect(await rowCount(db)).toBe(expected);
    });
  },
);
