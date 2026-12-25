// GET /v1/plans/:id/vehicle (Phase 2 map; DECISIONS 2026-12-08). The matching itself is tested
// on real feeds in packages/gtfs/src/vehicle.test.ts; this covers the route: which bus, the
// path, auth, validation and another device's plan.
//
// Real LTC route 13 (fixture ltc/2026-11-24), Tuesday 2026-12-01, as position.test.ts: home
// RICHQUEE, class 9:30 EST; the planned bus is trip 2317793, leaving RICHQUEE (seq 46) 13:48Z.
// stop_times.txt: seq 43 WELLHOR1 13:44:13Z, 44 WELLDUN3 13:46:00Z, 45 QUEECLAR 13:47:13Z, 58
// DELAHALL (the alighting stop) 14:01:00Z. trips.txt: block 114564;
// the trip before 2317793 in it is 2317719 (starts 12:17Z), the one after 2317727 (14:18Z).
// No real-time capture matches this zip's trip ids, so the Trip Updates here are built by hand
// in the shape the decoder gives; the matching itself is tested on real feeds in packages/gtfs.

import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TripUpdatesFeed } from '@busward/gtfs/rt';
import type { VehiclePositionsFeed } from '@busward/gtfs/rt-vehicles';
import { ErrorResponse, PlanVehicleResponse, TodayResponse } from '@busward/shared';
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import { createPlanner, type Planner } from '../engine/planner.ts';
import { createTimetables } from '../engine/timetables.ts';
import { sha256 } from '../feeds/capture.ts';
import { dbArchive } from '../feeds/static-refresh.ts';
import { backfillShapes } from '../feeds/static-loader.ts';
import { distanceM } from '@busward/gtfs/geo';
import { MAX_STOP_OFF_SHAPE_M } from '@busward/gtfs/shape';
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
const CLASS = {
  ...SAMPLE_ITEM,
  weekdays: [2],
  first_date: '2026-11-30',
  last_date: '2026-12-11',
};
const TRIP = '2317793';

describe.skipIf(testDatabaseUrl === undefined)(
  'GET /v1/plans/:id/vehicle (Postgres)',
  { timeout: 120_000 },
  () => {
    let pool: pg.Pool;
    const clock = testClock(`${DAY}T13:40:00Z`);
    let app: FastifyInstance;
    let planner: Planner;
    let vehicles: VehiclePositionsFeed | null = null;
    let tripUpdates: TripUpdatesFeed | null = null;
    let dev: TestDevice;
    let other: TestDevice;
    let planId: string;
    let returnId: string;

    beforeAll(async () => {
      pool = await freshTestPool();
      await loadFixtureFeed(pool);
      await dbArchive(pool).put(sha256(FIXTURE_ZIP), FIXTURE_ZIP, {
        fetchedAt: '2026-11-24T12:00:00Z',
        lastModified: null,
      });
      planner = createPlanner(
        {
          pool,
          timetables: createTimetables(pool),
          campusStops: standInCampusStops(),
          clock: clock.clock,
        },
        silent,
      );
      app = apiApp(
        pool,
        clock.clock,
        undefined,
        undefined,
        undefined,
        () => tripUpdates,
        () => vehicles,
      );
      other = await createDevice(app);
    });
    afterAll(async () => {
      await app.close();
      await pool.end();
    });

    beforeEach(async () => {
      clock.set(`${DAY}T13:40:00Z`);
      vehicles = null;
      tripUpdates = null;
      dev = await createDevice(app);
      await call('PUT', '/v1/places', { places: [{ stop_id: 'RICHQUEE' }] });
      await call('POST', '/v1/schedule-items', CLASS);
      await planner.replan(dev.id);
      const commutes = TodayResponse.parse((await call('GET', '/v1/today')).json()).commutes;
      planId = commutes.find((c) => c.kind === 'outbound')?.id ?? '';
      returnId = commutes.find((c) => c.kind === 'return')?.id ?? '';
      expect(planId).not.toBe('');
      expect(returnId).not.toBe('');
    });

    const call = (method: 'GET' | 'PUT' | 'POST', url: string, payload?: object, who = dev) =>
      app.inject({ method, url, headers: who.headers, ...(payload ? { payload } : {}) });
    const get = (id = planId, who = dev) => call('GET', `/v1/plans/${id}/vehicle`, undefined, who);
    const parsed = async (id = planId) => {
      const res = await get(id);
      expect(res.statusCode).toBe(200);
      return PlanVehicleResponse.parse(res.json());
    };
    /** A Vehicle Positions feed with one bus on `tripId`, measured `ageSecs` before now. */
    const bus = (
      tripId: string,
      ageSecs = 20,
      startDate = DAY,
      vehicleId: string | null = null,
    ): VehiclePositionsFeed => {
      const now = clock.clock();
      return {
        timestamp: now.subtract({ seconds: 5 }),
        rejected: 0,
        vehicles: [
          {
            vehicleId,
            tripId,
            startDate: Temporal.PlainDate.from(startDate),
            lat: 42.99,
            lon: -81.25,
            bearing: 180,
            timestamp: now.subtract({ seconds: ageSecs }),
          },
        ],
      };
    };
    const errorCode = (res: { json: () => unknown }) => ErrorResponse.parse(res.json()).error.code;
    const t = (hms: string) => Temporal.Instant.from(`${DAY}T${hms}Z`);
    /** Trip Updates naming bus B7 for the planned trip, with it next reaching WELLDUN3 (seq 44). */
    const named = (): TripUpdatesFeed => ({
      timestamp: clock.clock().subtract({ seconds: 5 }),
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
    });

    it("the planned bus's live position and its path from boarding to alighting", async () => {
      vehicles = bus(TRIP, 40);
      const r = await parsed();
      expect(r.plan_id).toBe(planId);
      expect(r.as_of).toBe(`${DAY}T13:40:00Z`);
      expect(r.reason).toBeNull();
      expect(r.vehicle).toEqual({
        lat: 42.99,
        lon: -81.25,
        bearing: 180,
        recorded_at: `${DAY}T13:39:20Z`,
        age_seconds: 40,
        status: 'on_this_trip',
      });
      expect(r.trip).toMatchObject({
        trip_id: TRIP,
        route_id: '13',
        route_short_name: '13',
        service_date: DAY,
        from_stop_id: 'RICHQUEE',
      });
      // The path is every stop the trip calls at from RICHQUEE to the alighting stop, in order.
      const expected = await pool.query<{ stop_id: string; lat: number; lon: number }>(
        `select st.stop_id, s.lat, s.lon from stop_times st
           join stops s on s.stop_id = st.stop_id and s.feed_version_id = st.feed_version_id
          where st.trip_id = $1
            and st.stop_sequence between
                (select stop_sequence from stop_times where trip_id = $1 and stop_id = 'RICHQUEE')
            and (select stop_sequence from stop_times where trip_id = $1 and stop_id = $2)
          order by st.stop_sequence`,
        [TRIP, r.trip?.to_stop_id],
      );
      expect(expected.rows.length).toBeGreaterThan(2);
      expect(r.trip?.path).toEqual(expected.rows);
    });

    it("the bus's street path from the trip's shape, cut at boarding and alighting", async () => {
      const r = await parsed();
      const path = r.trip?.path ?? [];
      const shape = r.trip?.shape ?? [];
      expect(path.length).toBeGreaterThan(2);
      // Far more points than stops: it follows the streets, not stop to stop.
      expect(shape.length).toBeGreaterThan(path.length);
      const first = path[0];
      const last = path[path.length - 1];
      if (first === undefined || last === undefined) throw new Error('no path');
      // Starts beside the boarding stop and ends beside the alighting stop.
      expect(distanceM(shape[0] ?? first, first)).toBeLessThan(MAX_STOP_OFF_SHAPE_M);
      expect(distanceM(shape[shape.length - 1] ?? last, last)).toBeLessThan(MAX_STOP_OFF_SHAPE_M);
      // Every point is one of the trip's shape points, apart from the two cut ends.
      const res = await pool.query<{ lats: number[]; lons: number[] }>(
        `select lats, lons from shapes
          where shape_id = (select shape_id from trips where trip_id = $1)`,
        [TRIP],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('trip has no shape row');
      const onShape = new Set(row.lats.map((lat, i) => `${String(lat)},${String(row.lons[i])}`));
      for (const p of shape.slice(1, -1)) {
        expect(onShape.has(`${String(p.lat)},${String(p.lon)}`)).toBe(true);
      }
      // And it is no shorter than the stop-to-stop line it replaces.
      const len = (l: readonly { lat: number; lon: number }[]) =>
        l.reduce((n, p, i) => (i === 0 ? 0 : n + distanceM(l[i - 1] ?? p, p)), 0);
      expect(len(shape)).toBeGreaterThan(len(path) - 2 * MAX_STOP_OFF_SHAPE_M);
    });

    it('no shape for the trip: shape is null and the stop path is unchanged', async () => {
      const before = await parsed();
      await pool.query('delete from shapes');
      try {
        const after = await parsed();
        expect(after.trip?.shape).toBeNull();
        expect(after.trip?.path).toEqual(before.trip?.path);
      } finally {
        await loadShapesAgain();
      }
    });

    /** Put the shapes back for the next test (backfill reads the archived zip). */
    const loadShapesAgain = async () => {
      expect((await backfillShapes(pool)).filled).toHaveLength(1);
    };

    it('no live position: null with the reason, the trip and path still given', async () => {
      const none = await parsed();
      expect(none.vehicle).toBeNull();
      expect(none.reason).toBe('feed_unavailable');
      expect(none.trip?.path.length).toBeGreaterThan(2);
      // Another trip's bus is not this one.
      vehicles = bus('2317794');
      expect(await parsed()).toMatchObject({ vehicle: null, reason: 'not_tracked' });
      // The same trip on another day is not this one.
      vehicles = bus(TRIP, 20, '2026-11-30');
      expect(await parsed()).toMatchObject({ vehicle: null, reason: 'not_tracked' });
      // A position over 120 s old is no position.
      vehicles = bus(TRIP, 121);
      expect(await parsed()).toMatchObject({ vehicle: null, reason: 'position_stale' });
    });

    it("where's my bus: stops away and the live departure while the bus is on the trip", async () => {
      tripUpdates = named();
      vehicles = bus(TRIP, 20, DAY, 'B7');
      const r = await parsed();
      expect(r.vehicle?.status).toBe('on_this_trip');
      expect(r.progress).toEqual({
        boarding: 'upcoming',
        departure: { at: `${DAY}T13:49:00Z`, scheduled_at: `${DAY}T13:48:00Z`, live: true },
        stops_away: 3,
        next_stop_id: 'WELLDUN3',
        // 43 WELLHOR1 is below the first stop LTC lists, so passed; the alighting stop is not in
        // the Trip Updates, so its timetabled arrival, not live.
        stops: [
          {
            stop_id: 'WELLHOR1',
            stop_sequence: 43,
            state: 'passed',
            at: null,
            live: false,
            role: null,
          },
          {
            stop_id: 'WELLDUN3',
            stop_sequence: 44,
            state: 'next',
            at: `${DAY}T13:47:30Z`,
            live: true,
            role: null,
          },
          {
            stop_id: 'QUEECLAR',
            stop_sequence: 45,
            state: 'upcoming',
            at: `${DAY}T13:48:00Z`,
            live: true,
            role: null,
          },
          {
            stop_id: 'RICHQUEE',
            stop_sequence: 46,
            state: 'upcoming',
            at: `${DAY}T13:49:00Z`,
            live: true,
            role: 'boarding',
          },
          {
            stop_id: 'DELAHALL',
            stop_sequence: 58,
            state: 'upcoming',
            at: `${DAY}T14:01:00Z`,
            live: false,
            role: 'alighting',
          },
        ],
      });
    });

    it('the named bus finishing the trip before ours in its block, labelled so', async () => {
      tripUpdates = named();
      vehicles = bus('2317719', 20, DAY, 'B7');
      const r = await parsed();
      expect(r.reason).toBeNull();
      expect(r.vehicle).toMatchObject({ lat: 42.99, status: 'finishing_previous_trip' });
      // Not on our trip yet: no stop count, but the departure LTC predicts.
      expect(r.progress).toMatchObject({ stops_away: null, departure: { live: true } });
      // The trip after ours in the block is not "previous".
      vehicles = bus('2317727', 20, DAY, 'B7');
      expect(await parsed()).toMatchObject({ vehicle: null, reason: 'not_tracked' });
    });

    it('no Trip Updates: the timetabled departure, labelled as not live', async () => {
      vehicles = bus(TRIP, 20, DAY, 'B7');
      const r = await parsed();
      expect(r.progress).toEqual({
        boarding: 'upcoming',
        departure: { at: `${DAY}T13:48:00Z`, scheduled_at: `${DAY}T13:48:00Z`, live: false },
        stops_away: null,
        next_stop_id: null,
        stops: [
          {
            stop_id: 'RICHQUEE',
            stop_sequence: 46,
            state: 'upcoming',
            at: `${DAY}T13:48:00Z`,
            live: false,
            role: 'boarding',
          },
          {
            stop_id: 'DELAHALL',
            stop_sequence: 58,
            state: 'upcoming',
            at: `${DAY}T14:01:00Z`,
            live: false,
            role: 'alighting',
          },
        ],
      });
    });

    it('the bus past the boarding stop, or the trip cancelled, says so', async () => {
      tripUpdates = {
        ...named(),
        trips: named().trips.map((x) => ({
          ...x,
          stops: x.stops.slice(2).map((st) => ({ ...st, stopSequence: 47, stopId: 'RICHKEN1' })),
        })),
      };
      vehicles = bus(TRIP, 20, DAY, 'B7');
      expect((await parsed()).progress).toMatchObject({
        boarding: 'passed',
        departure: null,
        stops: null,
      });
      tripUpdates = {
        ...named(),
        trips: named().trips.map((x) => ({ ...x, relationship: 'CANCELED' as const })),
      };
      const r = await parsed();
      expect(r).toMatchObject({ vehicle: null, reason: 'canceled' });
      expect(r.progress).toMatchObject({ boarding: 'canceled', departure: null, stops: null });
    });

    it('a return trip has no single planned bus', async () => {
      vehicles = bus(TRIP);
      expect(await parsed(returnId)).toMatchObject({
        trip: null,
        vehicle: null,
        reason: 'no_trip',
        progress: null,
      });
    });

    it('a transfer plan shows its first bus', async () => {
      // Make the stored plan a transfer: a second leg after the first (a later trip).
      await pool.query(
        `update commute_plans
            set plan = jsonb_set(jsonb_set(plan, '{primary,kind}', '"transfer"'),
                                 '{primary,legs}',
                                 (plan #> '{primary,legs}') ||
                                   jsonb_set(plan #> '{primary,legs,0}', '{tripId}', '"2317794"'))
          where id = $1`,
        [planId],
      );
      vehicles = {
        ...bus(TRIP),
        vehicles: [...bus('2317794').vehicles, ...bus(TRIP, 10).vehicles],
      };
      const r = await parsed();
      expect(r.trip?.trip_id).toBe(TRIP);
      expect(r.vehicle?.age_seconds).toBe(10);
    });

    it("another device's plan, or none at all, is 404; bad ids 400; no secret 401", async () => {
      vehicles = bus(TRIP);
      const theirs = await get(planId, other);
      expect(theirs.statusCode).toBe(404);
      expect(errorCode(theirs)).toBe('not_found');
      expect(theirs.payload).not.toContain(TRIP);
      expect((await get(crypto.randomUUID())).statusCode).toBe(404);
      const bad = await get('not-a-uuid');
      expect(bad.statusCode).toBe(400);
      expect(errorCode(bad)).toBe('invalid_request');
      const anon = await app.inject({ method: 'GET', url: `/v1/plans/${planId}/vehicle` });
      expect(anon.statusCode).toBe(401);
    });
  },
);
