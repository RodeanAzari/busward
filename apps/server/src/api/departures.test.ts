import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TripUpdatesFeed } from '@busward/gtfs/rt';
import { DeparturesResponse, ErrorResponse } from '@busward/shared';
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import { sha256 } from '../feeds/capture.ts';
import { dbArchive } from '../feeds/static-refresh.ts';
import {
  apiApp,
  createDevice,
  FIXTURE_ZIP,
  loadFixtureFeed,
  testClock,
  type TestDevice,
} from './testing.ts';

// Real LTC schedule (routes 02, 13) in force from 2026-11-29. Monday 2026-11-30 at WESTSAR2
// (Western at Sarnia Rd SB), route 02, stop_sequence 4, from stop_times.txt:
//   2314167, 8:03:00 · 2314132, 8:18:00 · 2314168, 8:33:00 · 2314133, 8:48:00
// Monday's 2314198 leaves WESTSAR2 at 24:21:00 (Tuesday 00:21).
const STOP = 'WESTSAR2';
const at = (s: string) => Temporal.ZonedDateTime.from(`${s}[America/Toronto]`).toInstant();

// Live data is a decoded TripUpdatesFeed whose shape mirrors the real LTC feed (fixture
// ltc/2026-11-24): SCHEDULED trips, no direction_id, stop updates with arrival and departure
// carrying absolute time and scheduled_time, passed stops already dropped. Trip IDs, stop IDs
// and scheduled times are taken from the fixture static (2314167: WESTSAR2 seq 4 at 8:03,
// WESTSAR4 seq 5 at 8:03:42).
function feedAt(
  timestamp: string,
  trip: { tripId: string; startDate: string; relationship?: 'SCHEDULED' | 'CANCELED' },
  stops: { seq: number; stopId: string; scheduled: string; delaySecs: number; skipped?: boolean }[],
): TripUpdatesFeed {
  return {
    timestamp: at(timestamp),
    rejected: 0,
    trips: [
      {
        tripId: trip.tripId,
        routeId: '02',
        directionId: null,
        startDate: Temporal.PlainDate.from(trip.startDate),
        relationship: trip.relationship ?? 'SCHEDULED',
        hasVehicle: true,
        stops: stops.map((s) => {
          const scheduled = at(s.scheduled);
          const event = { time: scheduled.add({ seconds: s.delaySecs }), scheduled };
          return {
            stopSequence: s.seq,
            stopId: s.stopId,
            skipped: s.skipped ?? false,
            arrival: s.skipped === true ? null : event,
            departure: s.skipped === true ? null : event,
          };
        }),
      },
    ],
  };
}

const LATE_8_03 = (timestamp = '2026-11-30T07:59:40') =>
  feedAt(timestamp, { tripId: '2314167', startDate: '2026-11-30' }, [
    { seq: 4, stopId: 'WESTSAR2', scheduled: '2026-11-30T08:03:00', delaySecs: 20 * 60 },
    { seq: 5, stopId: 'WESTSAR4', scheduled: '2026-11-30T08:03:42', delaySecs: 20 * 60 },
  ]);

describe.skipIf(testDatabaseUrl === undefined)('GET /v1/departures', { timeout: 30_000 }, () => {
  let pool: pg.Pool;
  const clock = testClock('2026-11-30T13:00:00Z'); // Monday 08:00 Toronto
  let feed: TripUpdatesFeed | null = null;
  let app: FastifyInstance;
  let dev: TestDevice;

  beforeAll(async () => {
    pool = await freshTestPool();
    await loadFixtureFeed(pool);
    await dbArchive(pool).put(sha256(FIXTURE_ZIP), FIXTURE_ZIP, {
      fetchedAt: '2026-11-24T12:00:00Z',
      lastModified: null,
    });
    app = apiApp(pool, clock.clock, undefined, undefined, undefined, () => feed);
    dev = await createDevice(app);
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const get = async (url = `/v1/departures?stop_id=${STOP}`) => {
    const res = await app.inject({ url, headers: dev.headers });
    return res;
  };
  const body = async (url?: string) => {
    const res = await get(url);
    expect(res.statusCode).toBe(200);
    return DeparturesResponse.parse(res.json());
  };
  const run = async <T>(now: string, f: TripUpdatesFeed | null, fn: () => Promise<T>) => {
    clock.set(at(now).toString());
    feed = f;
    try {
      return await fn();
    } finally {
      feed = null;
      clock.set('2026-11-30T13:00:00Z');
    }
  };

  it('without live data lists the timetable, labelled scheduled', async () => {
    const b = await body();
    expect(b).toMatchObject({
      stop_id: STOP,
      as_of: '2026-11-30T13:00:00Z',
      realtime: 'unavailable',
      realtime_as_of: null,
    });
    expect(b.departures.slice(0, 2)).toEqual([
      {
        trip_id: '2314167',
        route_id: '02',
        route_short_name: '02',
        headsign: '2A Argyle Mall via Hale & Trafalgar',
        service_date: '2026-11-30',
        scheduled_at: '2026-11-30T13:03:00Z',
        expected_at: '2026-11-30T13:03:00Z',
        time_source: 'scheduled',
        status: 'scheduled',
        delay_minutes: null,
        reliability: null,
      },
      expect.objectContaining({ trip_id: '2314132', expected_at: '2026-11-30T13:18:00Z' }),
    ]);
    expect(b.departures.length).toBeLessThanOrEqual(10);
    expect(b.departures.length).toBeGreaterThan(3);
  });

  it('merges a live prediction (late) and sorts by the time shown', async () => {
    const b = await run('2026-11-30T08:00:00', LATE_8_03(), () => body());
    expect(b.realtime).toBe('live');
    expect(b.realtime_as_of).toBe('2026-11-30T12:59:40Z');
    expect(b.departures.map((d) => d.trip_id).slice(0, 2)).toEqual(['2314132', '2314167']);
    expect(b.departures.find((d) => d.trip_id === '2314167')).toMatchObject({
      expected_at: '2026-11-30T13:23:00Z',
      scheduled_at: '2026-11-30T13:03:00Z',
      time_source: 'live',
      status: 'late',
      delay_minutes: 20,
    });
    // Trips without live data stay scheduled even while the feed is live.
    expect(b.departures.find((d) => d.trip_id === '2314132')?.time_source).toBe('scheduled');
  });

  it('marks an early bus', async () => {
    const f = feedAt('2026-11-30T07:59:40', { tripId: '2314132', startDate: '2026-11-30' }, [
      { seq: 4, stopId: 'WESTSAR2', scheduled: '2026-11-30T08:18:00', delaySecs: -4 * 60 },
    ]);
    const b = await run('2026-11-30T08:00:00', f, () => body());
    expect(b.departures.find((d) => d.trip_id === '2314132')).toMatchObject({
      expected_at: '2026-11-30T13:14:00Z',
      status: 'early',
      delay_minutes: -4,
      time_source: 'live',
    });
  });

  it('treats a stale feed (> 120 s) as no live data', async () => {
    // Feed header 07:59:40; at 08:01:41 it is 121 s old.
    const b = await run('2026-11-30T08:01:41', LATE_8_03(), () => body());
    expect(b.realtime).toBe('stale');
    expect(b.realtime_as_of).toBeNull();
    expect(b.departures.every((d) => d.time_source === 'scheduled')).toBe(true);
    expect(b.departures[0]).toMatchObject({ trip_id: '2314167', status: 'scheduled' });
    // At exactly 120 s it is still live.
    const fresh = await run('2026-11-30T08:01:40', LATE_8_03(), () => body());
    expect(fresh.realtime).toBe('live');
  });

  it('matches on start_date: live data for the same trip_id on another day is not used', async () => {
    const f = feedAt('2026-11-30T07:59:40', { tripId: '2314167', startDate: '2026-12-01' }, [
      { seq: 4, stopId: 'WESTSAR2', scheduled: '2026-11-30T08:03:00', delaySecs: 20 * 60 },
    ]);
    const b = await run('2026-11-30T08:00:00', f, () => body());
    expect(b.departures[0]).toMatchObject({ trip_id: '2314167', time_source: 'scheduled' });
  });

  it('shows a cancelled trip as cancelled at its timetabled time', async () => {
    const f = feedAt(
      '2026-11-30T07:59:40',
      { tripId: '2314167', startDate: '2026-11-30', relationship: 'CANCELED' },
      [
        {
          seq: 4,
          stopId: 'WESTSAR2',
          scheduled: '2026-11-30T08:03:00',
          delaySecs: 0,
          skipped: true,
        },
      ],
    );
    const b = await run('2026-11-30T08:00:00', f, () => body());
    expect(b.departures[0]).toMatchObject({
      trip_id: '2314167',
      status: 'cancelled',
      time_source: 'scheduled',
      expected_at: '2026-11-30T13:03:00Z',
      delay_minutes: null,
    });
  });

  it('shows a skipped stop as skipped', async () => {
    const f = feedAt('2026-11-30T07:59:40', { tripId: '2314167', startDate: '2026-11-30' }, [
      { seq: 4, stopId: 'WESTSAR2', scheduled: '2026-11-30T08:03:00', delaySecs: 0, skipped: true },
      { seq: 5, stopId: 'WESTSAR4', scheduled: '2026-11-30T08:03:42', delaySecs: 0 },
    ]);
    const b = await run('2026-11-30T08:00:00', f, () => body());
    expect(b.departures[0]).toMatchObject({ trip_id: '2314167', status: 'skipped' });
  });

  it('leaves out a bus that has already passed the stop', async () => {
    // The 8:03 ran a minute early: by the timetable alone it is still due at 08:02, but LTC
    // has dropped stop 4 from the trip, so the bus has gone.
    const f = feedAt('2026-11-30T08:01:50', { tripId: '2314167', startDate: '2026-11-30' }, [
      { seq: 5, stopId: 'WESTSAR4', scheduled: '2026-11-30T08:03:42', delaySecs: -60 },
    ]);
    const b = await run('2026-11-30T08:02:00', f, () => body());
    expect(b.departures.map((d) => d.trip_id)).not.toContain('2314167');
    const without = await run('2026-11-30T08:02:00', null, () => body());
    expect(without.departures[0]?.trip_id).toBe('2314167');
  });

  it("lists the previous service day's after-midnight trip, live on its own start_date", async () => {
    const f = feedAt('2026-12-01T00:09:50', { tripId: '2314198', startDate: '2026-11-30' }, [
      { seq: 4, stopId: 'WESTSAR2', scheduled: '2026-12-01T00:21:00', delaySecs: 3 * 60 },
    ]);
    const b = await run('2026-12-01T00:10:00', f, () => body());
    expect(b.departures[0]).toMatchObject({
      trip_id: '2314198',
      service_date: '2026-11-30',
      scheduled_at: '2026-12-01T05:21:00Z',
      expected_at: '2026-12-01T05:24:00Z',
      time_source: 'live',
      status: 'late',
      delay_minutes: 3,
    });
  });

  it('answers 404 for an unknown stop', async () => {
    const res = await get('/v1/departures?stop_id=NOSUCHSTOP');
    expect(res.statusCode).toBe(404);
    expect(ErrorResponse.parse(res.json()).error.code).toBe('stop_not_found');
  });

  it('rejects a missing, empty, over-long or extra parameter', async () => {
    for (const url of [
      '/v1/departures',
      '/v1/departures?stop_id=',
      `/v1/departures?stop_id=${'A'.repeat(101)}`,
      `/v1/departures?stop_id=${STOP}&limit=50`,
    ]) {
      const res = await get(url);
      expect(res.statusCode, url).toBe(400);
      expect(ErrorResponse.parse(res.json()).error.code).toBe('invalid_request');
    }
  });

  it('answers 503 no_static_feed when no schedule is in force', async () => {
    // The fixture schedule starts 2026-11-29.
    const res = await run('2026-11-25T08:00:00', null, () => get());
    expect(res.statusCode).toBe(503);
    expect(ErrorResponse.parse(res.json()).error.code).toBe('no_static_feed');
  });

  it('requires a device secret', async () => {
    const res = await app.inject({ url: `/v1/departures?stop_id=${STOP}` });
    expect(res.statusCode).toBe(401);
  });
});
