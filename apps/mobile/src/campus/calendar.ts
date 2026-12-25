import { parseAcademicCalendar, type AcademicCalendar } from '@busward/campus/calendar';
import file from '../../../../data/campus/academic-calendar.json';

// Western's term dates, bundled with the app from data/campus/academic-calendar.json (the
// Registrar's published sessional dates). A new academic year needs an app update,
// except for the new-term prompt (src/new-term), which prefers GET /v1/campus/:id (§7.2).

/** The bundled academic calendar, parsed and checked once. */
export const academicCalendar: AcademicCalendar = parseAcademicCalendar(file);
