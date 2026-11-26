import type { ScheduleItem, Skip, SkipRequest } from '@bustle/shared';
import { addDays, isIsoDate } from '../class-entry/dates';

// The Schedule tab (16-schedule): classes by weekday, the campus blocks they make, and the
// dates a skip applies to. Dates are YYYY-MM-DD in America/Toronto (`transitToday`); no
// Temporal on the phone yet (OPEN_QUESTIONS Q27), so plain calendar arithmetic.
//
// `occursOn` and `campusBlocks` follow the server's planner (packages/gtfs/src/day.ts,
// CLAUDE.md §5.2) so the screen shows what the alerts will do.

export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** ISO weekday of a date: 1 Monday … 7 Sunday. */
export function weekdayOf(iso: string): IsoWeekday {
  if (!isIsoDate(iso)) throw new Error('not a date');
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 Sunday
  return (js === 0 ? 7 : js) as IsoWeekday;
}

/** The next date on `weekday`, today included. */
export function nextDateOn(today: string, weekday: IsoWeekday): string {
  return addDays(today, (weekday - weekdayOf(today) + 7) % 7);
}

function daysBetween(a: string, b: string): number {
  const ms = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((ms(b) - ms(a)) / 86_400_000);
}

const mondayOf = (iso: string) => addDays(iso, 1 - weekdayOf(iso));

type Recurrence = Pick<
  ScheduleItem,
  'weekdays' | 'first_date' | 'last_date' | 'interval_weeks' | 'exdates'
>;

/** Whether the item meets on `date`: its weekday, in its dates, not excluded, on its week. */
export function occursOn(item: Recurrence, date: string): boolean {
  if (!item.weekdays.includes(weekdayOf(date))) return false;
  if (date < item.first_date || date > item.last_date) return false;
  if (item.exdates.includes(date)) return false;
  const weeks = daysBetween(mondayOf(item.first_date), mondayOf(date)) / 7;
  return weeks % Math.max(1, item.interval_weeks) === 0;
}

/**
 * The next date on `weekday`, from today on, when the item meets; null if it never meets on
 * that weekday again. "Skip this class this week" sends this date (skips.ts on the server).
 */
export function nextOccurrence(
  item: Recurrence,
  weekday: IsoWeekday,
  today: string,
): string | null {
  if (!item.weekdays.includes(weekday)) return null;
  for (let date = nextDateOn(today, weekday); date <= item.last_date; date = addDays(date, 7)) {
    if (occursOn(item, date)) return date;
  }
  return null;
}

/** The weekly timetable: classes still to come, not those whose last date has passed. */
export function currentItems(items: readonly ScheduleItem[], today: string): ScheduleItem[] {
  return items.filter((i) => i.last_date >= today);
}

/** Classes on a weekday, by start time, then end, then name. */
export function itemsOnWeekday(
  items: readonly ScheduleItem[],
  weekday: IsoWeekday,
): ScheduleItem[] {
  return items
    .filter((i) => i.weekdays.includes(weekday))
    .sort(
      (a, b) =>
        a.start_secs - b.start_secs || a.end_secs - b.end_secs || a.label.localeCompare(b.label),
    );
}

export interface DayTab {
  weekday: IsoWeekday;
  count: number;
}

/** The day selector: Monday to Friday always, Saturday and Sunday only when a class meets. */
export function dayTabs(items: readonly ScheduleItem[]): DayTab[] {
  const days: IsoWeekday[] = [1, 2, 3, 4, 5, 6, 7];
  return days
    .map((weekday) => ({ weekday, count: itemsOnWeekday(items, weekday).length }))
    .filter((d) => d.weekday <= 5 || d.count > 0);
}

/** The day shown first: today's weekday if it has a tab, else Monday. */
export function initialDay(tabs: readonly DayTab[], today: string): IsoWeekday {
  const wd = weekdayOf(today);
  return tabs.some((t) => t.weekday === wd) ? wd : 1;
}

export interface Block {
  items: ScheduleItem[];
  /** When the student can head home: the latest end in the block, seconds of day. */
  endSecs: number;
}

/**
 * §5.2 step 2: classes whose gap is under `homeGapMin` stay on campus together, one bus in and
 * one bus home. The gap is measured from the latest end so far, so a class inside a longer one
 * does not split the block.
 */
export function campusBlocks(items: readonly ScheduleItem[], homeGapMin: number): Block[] {
  const sorted = [...items].sort((a, b) => a.start_secs - b.start_secs || a.end_secs - b.end_secs);
  const blocks: Block[] = [];
  for (const item of sorted) {
    const cur = blocks[blocks.length - 1];
    if (cur !== undefined && item.start_secs - cur.endSecs < homeGapMin * 60) {
      cur.items.push(item);
      cur.endSecs = Math.max(cur.endSecs, item.end_secs);
    } else {
      blocks.push({ items: [item], endSecs: item.end_secs });
    }
  }
  return blocks;
}

/** "Skip this class" on one date. */
export function skipClassRequest(itemId: string, date: string): SkipRequest {
  return { date, item_id: itemId };
}

/** "Skip the whole day". */
export function skipDayRequest(date: string): SkipRequest {
  return { date, item_id: null };
}

/** The skip that stops this class on this date, if any: its own first, then the whole day. */
export function skipFor(
  skips: readonly Skip[],
  itemId: string,
  date: string,
): 'class' | 'day' | null {
  if (skips.some((s) => s.date === date && s.item_id === itemId)) return 'class';
  if (skips.some((s) => s.date === date && s.item_id === null)) return 'day';
  return null;
}

/** Whether the whole of `date` is skipped. */
export function daySkipped(skips: readonly Skip[], date: string): boolean {
  return skips.some((s) => s.date === date && s.item_id === null);
}
