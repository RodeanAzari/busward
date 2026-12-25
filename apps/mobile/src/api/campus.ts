import { parseAcademicCalendar, type AcademicCalendar } from '@busward/campus/calendar';
import { CampusResponse } from '@busward/shared';
import type { ApiClient, CallOptions } from './client';
import { expectJson, segment } from './http';

// The academic calendar from the server (CLAUDE.md §7.2), so a new academic year reaches the
// app without an app update.

type Api = Pick<ApiClient, 'request'>;

/** The answer's calendar, through the same consistency checks as the bundled file. */
export function calendarFromResponse(body: CampusResponse): AcademicCalendar {
  const { calendar } = body;
  return parseAcademicCalendar({
    // The API leaves out the file's note and verified flag; the app uses neither.
    note: '',
    verified: false,
    campus_id: body.campus_id,
    source_url: calendar.source_url,
    checked_on: calendar.checked_on,
    academic_years: calendar.academic_years.map((y) => ({
      id: y.id,
      terms: y.terms.map((t) => ({
        id: t.id,
        kind: t.kind,
        name: t.name,
        classes_start: t.classes.start,
        classes_end: t.classes.end,
        ...(t.reading_week !== null && { reading_week: t.reading_week }),
      })),
      summer_sessions: y.summer_sessions.map((s) => ({
        id: s.id,
        name: s.name,
        classes_start: s.classes.start,
        classes_end: s.classes.end,
      })),
      no_class_days: y.no_class_days,
      exam_periods: y.exam_periods,
    })),
  });
}

/** GET /v1/campus/:id, its calendar only. Throws if the dates are inconsistent. */
export async function getAcademicCalendar(
  api: Api,
  campusId: string,
  o?: CallOptions,
): Promise<AcademicCalendar> {
  const path = `/v1/campus/${segment(campusId)}`;
  return calendarFromResponse(
    expectJson(await api.request({ method: 'GET', path, ...o }), CampusResponse),
  );
}

/**
 * The calendar to use: the server's once loaded, unless the app's own copy was checked against
 * the Registrar more recently (an updated app before the server's next deploy).
 */
export function newerCalendar(
  bundled: AcademicCalendar,
  server: AcademicCalendar | undefined,
): AcademicCalendar {
  if (server === undefined) return bundled;
  return Temporal.PlainDate.compare(server.checkedOn, bundled.checkedOn) >= 0 ? server : bundled;
}
