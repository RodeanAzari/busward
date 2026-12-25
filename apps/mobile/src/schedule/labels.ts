import type { ScheduleItem } from '@busward/shared';
import { formatClock } from '../class-entry/clock';
import { formatDate } from '../class-entry/dates';
import { place } from '../onboarding/class-summary';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { weekdayOf, type IsoWeekday } from './week';

const s = strings.schedule;
const short = strings.classEntry.dayShort as Readonly<Record<string, string>>;
const long = strings.classEntry.dayNames as Readonly<Record<string, string>>;

export const dayShort = (d: IsoWeekday): string => short[`d${String(d)}`] ?? '';
export const dayName = (d: IsoWeekday): string => long[`d${String(d)}`] ?? '';

/** "No classes", "1 class", "3 classes". */
export function classCount(count: number): string {
  if (count === 0) return s.countNone;
  return count === 1 ? s.countOne : fill(s.countOther, { count });
}

/** "Tue, Dec 1, 2026". */
export function dateWithDay(iso: string): string {
  return fill(s.dayDate, { day: dayShort(weekdayOf(iso)), date: formatDate(iso) });
}

/** The line under the day selector: "Today, Nov 26, 2026" or "Next Tuesday, Dec 1, 2026". */
export function dayHeading(date: string, today: string): string {
  if (date === today) return fill(s.today, { date: formatDate(date) });
  return fill(s.next, { day: dayName(weekdayOf(date)), date: formatDate(date) });
}

/** "11:30 am to 12:30 pm · MC 110". */
export function classDetail(
  item: Pick<ScheduleItem, 'start_secs' | 'end_secs' | 'building_code' | 'room'>,
): string {
  return fill(s.classDetail, {
    start: formatClock(item.start_secs),
    end: formatClock(item.end_secs),
    place: place(item),
  });
}
