import type { ScheduleItem } from '@busward/shared';
import { strings } from '../strings';
import { fill } from '../strings/format';

const s = strings.onboarding.checkClasses;

/** "Mon, Wed, Fri", Monday first, whatever order the days were saved in. */
export function weekdaysShort(weekdays: readonly number[]): string {
  return [...weekdays]
    .sort((a, b) => a - b)
    .map((d) => {
      const name = (s.weekdays as Readonly<Record<string, string>>)[`d${String(d)}`];
      if (name === undefined) throw new Error(`Not an ISO weekday: ${String(d)}`);
      return name;
    })
    .join(s.daySeparator);
}

interface Clock {
  text: string;
  pm: boolean;
}

/** Seconds after midnight to 12-hour "9:30". 86 400 (an end at midnight) reads 12:00 a.m. */
function clock(secs: number): Clock {
  const minutes = Math.floor(secs / 60) % (24 * 60);
  const h24 = Math.floor(minutes / 60);
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return {
    text: `${String(h12)}:${String(minutes % 60).padStart(2, '0')}`,
    pm: h24 >= 12,
  };
}

/**
 * "9:30 to 10:30 a.m.", "11:30 a.m. to 12:30 p.m.". The design shows no a.m./p.m., but a class
 * can run in the evening, and the student is checking what they typed, so the time must not be
 * ambiguous. The marker is written once when both ends share it.
 */
export function timeRange(startSecs: number, endSecs: number): string {
  const a = clock(startSecs);
  const b = clock(endSecs);
  const marker = (c: Clock) => (c.pm ? s.pm : s.am);
  const start = a.pm === b.pm ? a.text : `${a.text} ${marker(a)}`;
  return fill(s.timeRange, { start, end: `${b.text} ${marker(b)}` });
}

/** "NS 145", or just "NS" without a room. */
export function place(item: Pick<ScheduleItem, 'building_code' | 'room'>): string {
  return item.room === null
    ? item.building_code
    : fill(s.room, { building: item.building_code, room: item.room });
}

/** The line under a class's name: "Mon, Wed, Fri · 9:30 to 10:30 a.m. · NS 145". */
export function classDetail(item: ScheduleItem): string {
  return [
    weekdaysShort(item.weekdays),
    timeRange(item.start_secs, item.end_secs),
    place(item),
  ].join(s.partSeparator);
}

/** Week order: by first day, then start time, then name, so the list reads like a timetable. */
export function sortClasses(items: readonly ScheduleItem[]): ScheduleItem[] {
  const firstDay = (i: ScheduleItem) => Math.min(...i.weekdays);
  return [...items].sort(
    (a, b) =>
      firstDay(a) - firstDay(b) || a.start_secs - b.start_secs || a.label.localeCompare(b.label),
  );
}
