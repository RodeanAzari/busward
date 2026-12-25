import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  loadAcademicCalendar,
  loadBuildings,
  type AcademicCalendar,
  type Building,
  type DateRange,
} from '@busward/campus';
import { CampusResponse } from '@busward/shared';
import { ApiError } from './errors.ts';

const range = (r: DateRange) => ({ start: r.start.toString(), end: r.end.toString() });

/** The response body for one campus's data files. */
export function campusResponse(
  buildings: readonly Building[],
  calendar: AcademicCalendar,
): CampusResponse {
  return CampusResponse.parse({
    campus_id: calendar.campusId,
    buildings: buildings.map((b) => ({
      code: b.code,
      name: b.name,
      lat: b.lat,
      lon: b.lon,
      aliases: b.aliases,
    })),
    calendar: {
      source_url: calendar.sourceUrl,
      checked_on: calendar.checkedOn.toString(),
      academic_years: calendar.years.map((y) => ({
        id: y.id,
        terms: y.terms.map((t) => ({
          id: t.id,
          kind: t.kind,
          name: t.name,
          classes: range(t.classes),
          reading_week: t.readingWeek ? range(t.readingWeek) : null,
        })),
        summer_sessions: y.summerSessions.map((s) => ({
          id: s.id,
          name: s.name,
          classes: range(s.classes),
        })),
        no_class_days: y.noClassDays.map((d) => ({ ...range(d), name: d.name })),
        exam_periods: y.examPeriods.map((d) => ({ ...range(d), name: d.name })),
      })),
    },
  });
}

/**
 * GET /v1/campus/:id (§7.2). Shared campus data, not device data; like /v1/stops it still
 * requires a device. The files ship with the server, so the body is built once at start-up and
 * its hash is the ETag.
 */
export function campusRoutes(
  app: FastifyInstance,
  body: CampusResponse = campusResponse(loadBuildings(), loadAcademicCalendar()),
): void {
  const json = JSON.stringify(body);
  const etag = `"campus-${createHash('sha256').update(json).digest('hex').slice(0, 16)}"`;
  app.get<{ Params: { id: string } }>('/v1/campus/:id', async (request, reply) => {
    if (request.params.id !== body.campus_id) {
      throw new ApiError(404, 'not_found', 'No such campus');
    }
    void reply
      .header('cache-control', 'private, max-age=86400')
      .header('etag', etag)
      .type('application/json');
    if (request.headers['if-none-match'] === etag) return reply.code(304).send();
    return reply.send(json);
  });
}
