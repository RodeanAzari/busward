import { readdirSync, readFileSync } from 'node:fs';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Observation } from '@busward/gtfs/observe';
import { decodeTripUpdates, type TripUpdatesFeed } from '@busward/gtfs/rt';
import { freshTestDb, testDatabaseUrl } from '../db/test-db.ts';
import { createFeedLogger, writeObservations } from './feed-logger.ts';
import { loadStaticFeed } from './static-loader.ts';

// The logged scheduled time comes from the timetable in force, never from LTC's scheduled_time
// (DECISIONS.md 2026-12-01). Fixture ltc/2026-11-30 (routes 02, 13): its static zip is the
// schedule in force on Monday 2026-11-30, so live trip IDs match it. Expected values were read
// from stop_times.txt and the decoded snapshots with a throwaway script, not from this code.
// Seconds are after the service-day origin; Toronto is UTC−5.
//
//   2314264 (02) seq 17 ARGYMAL2, timed wait: timetable arrive 20:07 (72420), depart 20:17
//     (73020). Not yet tracked: LTC sends departure time and scheduled_time 20:07 (01:07Z).
//   2314261 (02) seq 17 ARGYMAL2, timed wait, tracked: depart 18:48 (67680); last prediction
//     18:49:59 (23:49:59Z), LTC scheduled_time 18:48.
//   2317762 (13) seq 59 OSGOFITZ, ordinary stop: 18:46:33 (67593); last prediction 23:47:10Z.
//   2314188 (02) seq 19 WELLDUN3, skipped; LTC sent no times; timetable 18:48 (67680).

const ROOT = new URL('../../../../data/fixtures/ltc/2026-11-30/', import.meta.url);
const FEEDS: TripUpdatesFeed[] = readdirSync(new URL('rt/', ROOT))
  .sort()
  .map((s) =>
    decodeTripUpdates(new Uint8Array(readFileSync(new URL(`rt/${s}/tripUpdates.pb`, ROOT)))),
  );
const STATIC = new Uint8Array(readFileSync(new URL('static.zip', ROOT)));
const DAY = Temporal.PlainDate.from('2026-11-30');
const LOADED_AT = () => Temporal.Instant.from('2026-11-20T08:30:00Z');

/**
 * The next schedule as LTC publishes it: weeks early, starting after the fixture day, with every
 * trip_id renumbered (CLAUDE.md §4.1 items 3 and 9). Loaded after the real one, so it is the
 * newest version but not the one in force on 2026-11-30.
 */
function nextSchedule(): Uint8Array {
  const files = unzipSync(STATIC);
  const edit = (name: string, f: (text: string) => string) => {
    const file = files[name];
    if (file === undefined) throw new Error(`fixture has no ${name}`);
    files[name] = strToU8(f(strFromU8(file)));
  };
  edit('feed_info.txt', (t) => t.replace('20261129,', '20261207,'));
  edit('stop_times.txt', (t) => t.replace(/^(\d+),/gm, '9$1,'));
  edit('trips.txt', (t) => t.replace(/^([^,\n]*,[^,\n]*,)(\d+),/gm, '$19$2,'));
  return zipSync(files);
}

/** The observation the tracker makes from a stop's last snapshot, read from a real feed. */
function observedFromFeed(tripId: string, stopSequence: number): Observation {
  const has = (f: TripUpdatesFeed) =>
    f.trips.some(
      (t) => t.tripId === tripId && t.stops.some((s) => s.stopSequence === stopSequence),
    );
  const feed = FEEDS.findLast(has);
  const trip = feed?.trips.find((t) => t.tripId === tripId && t.startDate.equals(DAY));
  const stop = trip?.stops.find((s) => s.stopSequence === stopSequence);
  const event = stop?.departure ?? stop?.arrival;
  if (trip === undefined || stop === undefined || event == null) {
    throw new Error(`no prediction for ${tripId} seq ${String(stopSequence)} in the fixture`);
  }
  return {
    serviceDate: trip.startDate,
    tripId,
    stopSequence,
    routeId: trip.routeId,
    directionId: trip.directionId,
    stopId: stop.stopId,
    scheduled: event.scheduled,
    observed: event.time,
    delaySecs:
      event.scheduled === null
        ? null
        : Math.round(event.time.since(event.scheduled).total('seconds')),
    wasCanceled: false,
    wasSkipped: false,
  };
}

const quiet = { info: () => undefined, warn: () => undefined };

describe.skipIf(testDatabaseUrl === undefined)(
  'feed logger scheduled times from the timetable (Postgres)',
  { timeout: 60_000 },
  () => {
    let db: pg.Client;
    let inForce: number;

    async function row(tripId: string, stopSequence: number): Promise<unknown[]> {
      const r = await db.query<Record<string, unknown>>(
        `select stop_id, scheduled_departure_secs, observed_departure_ts::text as observed,
                delay_secs, was_skipped, feed_version_id = $3 as in_force
           from rt_observations
          where service_date = '2026-11-30' and trip_id = $1 and stop_sequence = $2`,
        [tripId, stopSequence, inForce],
      );
      return r.rows;
    }

    beforeAll(async () => {
      db = await freshTestDb();
      const real = await loadStaticFeed(db, STATIC, LOADED_AT);
      inForce = real.id;
      const next = await loadStaticFeed(db, nextSchedule(), () => LOADED_AT().add({ hours: 24 }));
      expect(next.status).toBe('loaded');
    });
    afterAll(async () => {
      await (db as pg.Client | undefined)?.end();
    });
    beforeEach(async () => {
      await db.query('truncate rt_observations');
    });

    it('logs the timetabled departure, not the arrival, at a timed wait LTC is not tracking', async () => {
      const o = observedFromFeed('2314264', 17);
      // The fixture really says what the comment says: arrival sent as both times.
      expect(o.scheduled?.toString()).toBe('2026-12-01T01:07:00Z');
      expect(o.observed?.toString()).toBe('2026-12-01T01:07:00Z');
      await writeObservations(db, [o]);
      expect(await row('2314264', 17)).toEqual([
        {
          stop_id: 'ARGYMAL2',
          scheduled_departure_secs: 73020, // 20:17, not the 20:07 arrival
          // The bus will not leave before its timetabled departure (live.ts expectedDeparture).
          observed: '2026-12-01 01:17:00+00',
          delay_secs: 0,
          was_skipped: false,
          in_force: true,
        },
      ]);
    });

    it('keeps a tracked bus at a timed wait as LTC predicted it', async () => {
      const logger = createFeedLogger(db, quiet);
      for (const f of FEEDS) await logger.onTripUpdates(f);
      expect(await row('2314261', 17)).toEqual([
        {
          stop_id: 'ARGYMAL2',
          scheduled_departure_secs: 67680,
          observed: '2026-11-30 23:49:59+00',
          delay_secs: 119,
          was_skipped: false,
          in_force: true,
        },
      ]);
    });

    it('leaves an ordinary stop as before and fills a skipped stop LTC sent no time for', async () => {
      const logger = createFeedLogger(db, quiet);
      for (const f of FEEDS) await logger.onTripUpdates(f);
      expect(await row('2317762', 59)).toEqual([
        {
          stop_id: 'OSGOFITZ',
          scheduled_departure_secs: 67593,
          observed: '2026-11-30 23:47:10+00',
          delay_secs: 37,
          was_skipped: false,
          in_force: true,
        },
      ]);
      expect(await row('2314188', 19)).toEqual([
        {
          stop_id: 'WELLDUN3',
          scheduled_departure_secs: 67680,
          observed: null,
          delay_secs: null,
          was_skipped: true,
          in_force: true,
        },
      ]);
    });

    it('every logged row carries the departure of its own trip and stop in the version in force', async () => {
      const logger = createFeedLogger(db, quiet);
      for (const f of FEEDS) await logger.onTripUpdates(f);
      const r = await db.query<{ total: string; matching: string }>(
        `select count(*)::text as total,
                count(*) filter (where o.scheduled_departure_secs = st.departure_secs
                                   and o.feed_version_id = $1)::text as matching
           from rt_observations o
           left join stop_times st
             on st.feed_version_id = $1 and st.trip_id = o.trip_id
            and st.stop_sequence = o.stop_sequence and st.stop_id = o.stop_id`,
        [inForce],
      );
      expect(r.rows).toEqual([{ total: '73', matching: '73' }]);
    });

    it('logs no scheduled time or delay for a stop the timetable does not have at that place', async () => {
      // LTC's live stop list can differ from the static trip (2026-11-30: trip 2320649 listed a
      // stop, EXEWONDE, that the zip's trip does not have). A real observation, moved there.
      const real = observedFromFeed('2317762', 59);
      await writeObservations(db, [{ ...real, stopId: 'EXEWONDE' }]);
      expect(await row('2317762', 59)).toEqual([
        {
          stop_id: 'EXEWONDE',
          scheduled_departure_secs: null,
          observed: '2026-11-30 23:47:10+00', // LTC's prediction, kept as sent
          delay_secs: null,
          was_skipped: false,
          in_force: true,
        },
      ]);
    });
  },
);
