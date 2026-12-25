// POST /v1/schedule-items/:id/next-trip (founder decision 2026-12-08, "next class from here"):
// the buses that get the student to one of today's classes from where they are now, for a
// class the daily plan assumes they reach on foot from the one before (§5.2 campus blocks).
//
// Privacy (CLAUDE.md §9 principle 3, as widened 2026-12-08): the phone sends stop ids with walk
// minutes that it worked out itself, never coordinates (the schema refuses any other field),
// and only inside the window before the class (from its block's first class until it starts). Nothing from the request is stored or logged:
// the answer is computed and returned, and no row is written.

import type { FastifyInstance } from 'fastify';
import { campusBlocks } from '@busward/gtfs/day';
import { planNextTrip, type NextTripChoice } from '@busward/gtfs/next-trip';
import type { PlannedOption } from '@busward/gtfs/plan';
import type { StopWalk } from '@busward/gtfs/search';
import {
  inNextTripWindow,
  NextTripRequest,
  NextTripResponse,
  nextTripWindow,
  transitDate,
  type TodayOption,
} from '@busward/shared';
import { z } from 'zod';
import type { CampusStops } from '../engine/campus-stops.ts';
import { itemsToday } from '../engine/plan-device.ts';
import { deviceIdOf } from './auth.ts';
import { ApiError, parseRequest } from './errors.ts';
import { forecastOf, liveSource, type LiveNow, type TodayDeps } from './today.ts';

export interface NextTripDeps extends TodayDeps {
  /** Each building's candidate stops (§4.5); absent, the route answers 503. */
  campusStops?: CampusStops | undefined;
}

const todayOption = (o: PlannedOption): TodayOption => ({
  kind: o.kind,
  leave_at: o.leaveAt.toString(),
  door_arrival_at: o.doorArrivalAt.toString(),
  legs: o.legs.map((l) => ({
    trip_id: l.tripId,
    route_id: l.routeId,
    service_date: l.serviceDate.toString(),
    from_stop_id: l.fromStopId,
    to_stop_id: l.toStopId,
    depart_at: l.departAt.toString(),
    arrive_at: l.arriveAt.toString(),
  })),
});

const choiceOf = (c: NextTripChoice, live: LiveNow) => ({
  option: todayOption(c.option),
  forecast: forecastOf(c.option, live),
  minutes_late: c.minutesLate,
});

export function nextTripRoutes(app: FastifyInstance, deps: NextTripDeps): void {
  const liveNow = liveSource(deps.currentTripUpdates);

  app.post('/v1/schedule-items/:id/next-trip', async (request) => {
    const { id } = parseRequest(z.strictObject({ id: z.uuid() }), request.params);
    const body = parseRequest(NextTripRequest, request.body);
    const deviceId = deviceIdOf(request);
    const now = deps.clock();
    const date = transitDate(now);

    // Another device's class and a class that does not exist look the same (§10.3).
    const owned = await deps.pool.query(
      'select 1 from schedule_items where id = $1 and device_id = $2',
      [id, deviceId],
    );
    if (owned.rows.length === 0) throw new ApiError(404, 'not_found', 'Class not found');

    const { settings, places, items } = await itemsToday(deps.pool, deviceId, date);
    const item = items.find((i) => i.id === id);
    if (item === undefined || settings === undefined) {
      throw new ApiError(409, 'not_today', 'This class is not on today’s plan');
    }
    // The first class of a block has its own commute: its window is empty.
    const block = campusBlocks(items, settings.home_gap_min).find((b) => b.items.includes(item));
    const blockStart = block?.first.startSecs ?? item.startSecs;
    if (!inNextTripWindow(nextTripWindow(date, blockStart, item.startSecs), now)) {
      throw new ApiError(409, 'outside_window', 'Outside the window before this class');
    }

    const origins: StopWalk[] =
      body.from === 'home'
        ? places.map((p) => ({ stopId: p.stop_id, walkMin: p.walk_minutes }))
        : body.stops.map((s) => ({ stopId: s.stop_id, walkMin: s.walk_minutes }));
    if (origins.length === 0) throw new ApiError(409, 'no_home_stop', 'No home stop set');

    const day = await deps.timetables.forDate(date);
    if (day === null || deps.campusStops === undefined) {
      throw new ApiError(503, 'no_timetable', 'No timetable for today');
    }
    const live = liveNow(now);
    const trip = planNextTrip(day.timetable, {
      origins,
      campus: deps.campusStops.forIndex(day.timetable.index)(item.buildingCode),
      building: deps.campusStops.positionOf(item.buildingCode),
      startSecs: item.startSecs,
      endSecs: item.endSecs,
      arriveBufferMin: settings.arrive_buffer_min,
      now,
      live: live.index,
    });

    // Deliberately no log line: even "asked from nearby stops" says where the student was not.
    return NextTripResponse.parse({
      item_id: id,
      as_of: now.toString(),
      realtime_as_of: live.asOf,
      class_start_at: trip.classStartAt.toString(),
      target_at: trip.targetAt.toString(),
      status: trip.status === 'PLANNED' ? 'planned' : 'no_route',
      primary: trip.status === 'PLANNED' ? choiceOf(trip.primary, live) : null,
      backup:
        trip.status === 'PLANNED' && trip.backup !== null ? choiceOf(trip.backup, live) : null,
      walk_instead_minutes: trip.status === 'PLANNED' ? (trip.walkInstead?.minutes ?? null) : null,
    });
  });
}
