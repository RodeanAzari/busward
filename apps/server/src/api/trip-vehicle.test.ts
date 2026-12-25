// POST /v1/trips/vehicle (founder decision 2026-12-09, Map tab): the plan route's answer for a
// leg the phone names. The answer-building is shared with GET /v1/plans/:id/vehicle and tested
// in depth there (vehicle.test.ts); this covers what is new: the leg is rebuilt from the
// timetable (trip, date, stop order), the date window, privacy (no row, no log line, no
// unknown field), auth and the rate limit.
//
// Same real data as vehicle.test.ts: LTC route 13 (fixture ltc/2026-11-24, feed 2026-11-29 to
// 2027-02-06), trip 2317793 on Tuesday 2026-12-01 (service 2, weekdays; not 2026-12-25 per
// calendar_dates.txt). stop_times.txt: seq 46 RICHQUEE 8:48:00, seq 58 DELAHALL 9:01:00; the
// trip starts at WHITOMA1 (seq 1) and ends at MASOSTO4 (seq 65). The Trip Updates and Vehicle
// Positions are in the shape the decoder gives, as in vehicle.test.ts (no real-time capture
// matches this zip's trip ids).

import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TripUpdatesFeed } from '@busward/gtfs/rt';
import type { VehiclePositionsFeed } from '@busward/gtfs/rt-vehicles';
import {
  ErrorResponse,
  PlanVehicleResponse,
  TodayResponse,
  TripVehicleResponse,
} from '@busward/shared';
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import { createPlanner } from '../engine/planner.ts';
import { createTimetables } from '../engine/timetables.ts';
import { sha256 } from '../feeds/capture.ts';
import { dbArchive } from '../feeds/static-refresh.ts';
import { loggerOptions } from '../log.ts';
import { silent } from '../notify/testing.ts';
import {
  apiApp,
  createDevice,
  FIXTURE_ZIP,
  loadFixtureFeed,
  SAMPLE_ITEM,
  standInCampusStops,
  testClock,
  type TestDevice,
} from './testing.ts';

const DAY = '2026-12-01';
const TRIP = '2317793';
const LEG = { trip_id: TRIP, service_date: DAY, from_stop_id: 'RICHQUEE', to_stop_id: 'DELAHALL' };

function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, done) {
      lines.push(chunk.toString());
      done();
    },
  });
  return { stream, text: () => lines.join('') };
}

describe.skipIf(testDatabaseUrl === undefined)(
  'POST /v1/trips/vehicle (Postgres)',
  { timeout: 120_000 },
  () => {
    let pool: pg.Pool;
    const clock = testClock(`${DAY}T13:40:00Z`);
    let app: FastifyInstance;
    let vehicles: VehiclePositionsFeed | null = null;
    let tripUpdates: TripUpdatesFeed | null = null;
    const replans: string[] = [];
    const logs = capture();
    let dev: TestDevice;

    beforeAll(async () => {
      pool = await freshTestPool();
      await loadFixtureFeed(pool);
      await dbArchive(pool).put(sha256(FIXTURE_ZIP), FIXTURE_ZIP, {
        fetchedAt: '2026-11-24T12:00:00Z',
        lastModified: null,
      });
      app = apiApp(
        pool,
        clock.clock,
        { ...loggerOptions('debug'), stream: logs.stream },
        undefined,
        (d) => replans.push(d),
        () => tripUpdates,
        () => vehicles,
      );
    });
    afterAll(async () => {
      await app.close();
      await pool.end();
    });

    beforeEach(async () => {
      clock.set(`${DAY}T13:40:00Z`);
      vehicles = null;
      tripUpdates = null;
      // A new device each test keeps the per-device rate limit out of the way.
      dev = await createDevice(app);
      replans.length = 0;
    });

    const post = (payload: object, who: TestDevice | null = dev) =>
      app.inject({
        method: 'POST',
        url: '/v1/trips/vehicle',
        headers: who?.headers ?? {},
        payload,
      });
    const errorCode = (res: { json: () => unknown }) => ErrorResponse.parse(res.json()).error.code;
    const t = (hms: string) => Temporal.Instant.from(`${DAY}T${hms}Z`);
    /** Bus B7 on the trip, 20 s ago; Trip Updates with it next reaching WELLDUN3 (seq 44). */
    const live = () => {
      const now = clock.clock();
      vehicles = {
        timestamp: now.subtract({ seconds: 5 }),
        rejected: 0,
        vehicles: [
          {
            vehicleId: 'B7',
            tripId: TRIP,
            startDate: Temporal.PlainDate.from(DAY),
            lat: 42.99,
            lon: -81.25,
            bearing: 180,
            timestamp: now.subtract({ seconds: 20 }),
          },
        ],
      };
      tripUpdates = {
        timestamp: now.subtract({ seconds: 5 }),
        rejected: 0,
        trips: [
          {
            tripId: TRIP,
            routeId: '13',
            directionId: 1,
            startDate: Temporal.PlainDate.from(DAY),
            relationship: 'SCHEDULED',
            hasVehicle: true,
            vehicleId: 'B7',
            stops: [
              ['WELLDUN3', 44, '13:47:30', '13:46:00'],
              ['QUEECLAR', 45, '13:48:00', '13:47:13'],
              ['RICHQUEE', 46, '13:49:00', '13:48:00'],
            ].map(([stopId, seq, time, sch]) => {
              const e = { time: t(String(time)), scheduled: t(String(sch)) };
              return {
                stopId: String(stopId),
                stopSequence: Number(seq),
                skipped: false,
                arrival: e,
                departure: e,
              };
            }),
          },
        ],
      };
    };

    it('answers exactly what the plan route answers for the same leg, minus plan_id', async () => {
      // A real stored plan from the planner: home RICHQUEE, class at 9:30 EST on Tuesdays.
      await app.inject({
        method: 'PUT',
        url: '/v1/places',
        headers: dev.headers,
        payload: { places: [{ stop_id: 'RICHQUEE' }] },
      });
      await app.inject({
        method: 'POST',
        url: '/v1/schedule-items',
        headers: dev.headers,
        payload: {
          ...SAMPLE_ITEM,
          weekdays: [2],
          first_date: '2026-11-30',
          last_date: '2026-12-11',
        },
      });
      const planner = createPlanner(
        {
          pool,
          timetables: createTimetables(pool),
          campusStops: standInCampusStops(),
          clock: clock.clock,
        },
        silent,
      );
      await planner.replan(dev.id);
      const today = TodayResponse.parse(
        (await app.inject({ url: '/v1/today', headers: dev.headers })).json(),
      );
      const planId = today.commutes.find((c) => c.kind === 'outbound')?.id ?? '';
      const fromPlan = async () => {
        const res = await app.inject({
          url: `/v1/plans/${planId}/vehicle`,
          headers: dev.headers,
        });
        expect(res.statusCode).toBe(200);
        return TripVehicleResponse.parse(PlanVehicleResponse.parse(res.json()));
      };
      const fromTrip = async () => {
        const res = await post(LEG);
        expect(res.statusCode).toBe(200);
        return TripVehicleResponse.parse(res.json());
      };

      // The planner chose this very leg, or the comparison proves nothing.
      expect((await fromPlan()).trip).toMatchObject({
        trip_id: TRIP,
        from_stop_id: 'RICHQUEE',
        to_stop_id: 'DELAHALL',
      });
      // No feeds: the trip, path and shape, the timetabled departure, no bus.
      const quiet = await fromTrip();
      expect(quiet).toEqual(await fromPlan());
      expect(quiet).toMatchObject({ vehicle: null, reason: 'feed_unavailable' });
      expect(quiet.trip?.route_id).toBe('13');
      expect(quiet.trip?.path[0]?.stop_id).toBe('RICHQUEE');
      expect(quiet.trip?.path.at(-1)?.stop_id).toBe('DELAHALL');
      expect(quiet.trip?.shape?.length).toBeGreaterThan(quiet.trip?.path.length ?? 0);
      // Live: the bus on the trip, three stops away, the live departure.
      live();
      const busy = await fromTrip();
      expect(busy).toEqual(await fromPlan());
      expect(busy.vehicle?.status).toBe('on_this_trip');
      expect(busy.progress).toMatchObject({
        stops_away: 3,
        departure: { at: `${DAY}T13:49:00Z`, live: true },
      });
    });

    it('a leg the student never planned: any stops the trip serves in order', async () => {
      // WHITOMA1 (seq 1) → MASOSTO4 (seq 65): the whole trip, ending where riders may alight.
      const res = await post({ ...LEG, from_stop_id: 'WHITOMA1', to_stop_id: 'MASOSTO4' });
      expect(res.statusCode).toBe(200);
      const r = TripVehicleResponse.parse(res.json());
      expect(r.trip?.path).toHaveLength(65);
      expect(r.progress?.stops?.map((s) => s.role)).toEqual(['boarding', 'alighting']);
    });

    it('after midnight, the previous service date is accepted', async () => {
      clock.set('2026-12-02T05:30:00Z'); // 00:30 in Toronto on 2026-12-02
      const res = await post(LEG);
      expect(res.statusCode).toBe(200);
      expect(TripVehicleResponse.parse(res.json()).trip?.service_date).toBe(DAY);
    });

    it('404 trip_not_found for an unknown trip, stops not on it or in the wrong order', async () => {
      for (const payload of [
        { ...LEG, trip_id: 'NOSUCHTRIP' },
        { ...LEG, trip_id: '2314240' }, // a real route 2 trip that does not call at these stops
        { ...LEG, from_stop_id: 'DELAHALL', to_stop_id: 'RICHQUEE' },
        { ...LEG, to_stop_id: 'RICHQUEE' },
        { ...LEG, from_stop_id: 'DUNDADE2' },
        { ...LEG, to_stop_id: 'NOSUCHSTOP' },
        // MASOSTO4 is the last stop: pickup_type 1, and nothing after it anyway.
        { ...LEG, from_stop_id: 'MASOSTO4', to_stop_id: 'DELAHALL' },
      ]) {
        const res = await post(payload);
        expect(res.statusCode, JSON.stringify(payload)).toBe(404);
        expect(errorCode(res)).toBe('trip_not_found');
      }
    });

    it('404 trip_not_found for a date the trip does not run or outside today and yesterday', async () => {
      // Tomorrow, two days ago, a later weekday: outside today and yesterday.
      for (const service_date of ['2026-12-02', '2026-11-29', '2027-01-05']) {
        const res = await post({ ...LEG, service_date });
        expect(res.statusCode, service_date).toBe(404);
        expect(errorCode(res)).toBe('trip_not_found');
      }
      // Yesterday's run of the trip is accepted (it may still be running after midnight).
      expect((await post({ ...LEG, service_date: '2026-11-30' })).statusCode).toBe(200);
      // Within the window but not a day the trip runs: Sunday, and the 2026-12-25 holiday.
      clock.set('2026-11-30T13:40:00Z');
      expect((await post({ ...LEG, service_date: '2026-11-30' })).statusCode).toBe(200);
      expect((await post({ ...LEG, service_date: '2026-11-29' })).statusCode).toBe(404);
      clock.set('2026-12-25T13:40:00Z');
      const holiday = await post({ ...LEG, service_date: '2026-12-25' });
      expect(holiday.statusCode).toBe(404);
      expect(errorCode(holiday)).toBe('trip_not_found');
    });

    it('503 no_timetable when no feed version covers the date', async () => {
      clock.set('2027-03-02T13:40:00Z'); // after the fixture feed's end, 2027-02-06
      const res = await post({ ...LEG, service_date: '2027-03-02' });
      expect(res.statusCode).toBe(503);
      expect(errorCode(res)).toBe('no_timetable');
    });

    it('400 for an unknown field (no coordinates) or a malformed body', async () => {
      for (const payload of [
        { ...LEG, lat: 42.99, lon: -81.25 },
        { ...LEG, plan_id: crypto.randomUUID() },
        { ...LEG, service_date: '2026-12-1' },
        { ...LEG, service_date: '2026-13-01' },
        { ...LEG, trip_id: '' },
        { trip_id: TRIP, service_date: DAY, from_stop_id: 'RICHQUEE' },
        { ...LEG, trip_id: 'x'.repeat(101) },
      ]) {
        const res = await post(payload);
        expect(res.statusCode, JSON.stringify(payload)).toBe(400);
        expect(errorCode(res)).toBe('invalid_request');
      }
    });

    it('401 without a device secret', async () => {
      const res = await post(LEG, null);
      expect(res.statusCode).toBe(401);
      expect(res.payload).not.toContain('RICHQUEE');
    });

    it('stores nothing, logs no trip or stop, and does not re-plan', async () => {
      const counts = async () => {
        const tables = await pool.query<{ t: string }>(
          `select table_name as t from information_schema.tables
            where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`,
        );
        const out: Record<string, number> = {};
        for (const { t: table } of tables.rows) {
          const r = await pool.query<{ n: string }>(`select count(*) as n from "${table}"`);
          out[table] = Number(r.rows[0]?.n);
        }
        return out;
      };
      live();
      const before = await counts();
      const logStart = logs.text().length;
      expect((await post(LEG)).statusCode).toBe(200);
      expect((await post({ ...LEG, to_stop_id: 'NOSUCHSTOP' })).statusCode).toBe(404);
      expect((await post({ ...LEG, lat: 1 })).statusCode).toBe(400);
      expect(await counts()).toEqual(before);
      const logged = logs.text().slice(logStart);
      // The logger is on, or this proves nothing.
      expect(logged).toContain('/v1/trips/vehicle');
      for (const secret of [TRIP, 'RICHQUEE', 'DELAHALL', 'NOSUCHSTOP', DAY]) {
        expect(logged).not.toContain(secret);
      }
      expect(replans).toEqual([]);
    });

    it('is rate limited per device: 12 a minute', async () => {
      const statuses: number[] = [];
      for (let i = 0; i < 13; i++) statuses.push((await post(LEG)).statusCode);
      expect(statuses).toEqual([...Array<number>(12).fill(200), 429]);
      // Another device is not affected.
      expect((await post(LEG, await createDevice(app))).statusCode).toBe(200);
      clock.set(`${DAY}T13:41:00Z`);
      expect((await post(LEG)).statusCode).toBe(200);
    });
  },
);
