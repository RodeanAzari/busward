// Reads the calendar file from disk (server and tests). The phone bundles the JSON instead and
// imports the pure parser from '@busward/campus/calendar', which must not pull in node:fs.

import { readFileSync } from 'node:fs';
import { parseAcademicCalendar, type AcademicCalendar } from './calendar.ts';

export function loadAcademicCalendar(
  url = new URL('../../../data/campus/academic-calendar.json', import.meta.url),
): AcademicCalendar {
  return parseAcademicCalendar(JSON.parse(readFileSync(url, 'utf8')));
}
