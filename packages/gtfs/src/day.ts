// Which schedule items happen on a date, grouped into campus blocks (CLAUDE.md §5.1, §5.2 steps 1–2).

/** A confirmed schedule item (§5.1, §7.3). Label and room are display-only and not needed here. */
export interface ScheduleItem {
  readonly id: string;
  readonly buildingCode: string;
  /** ISO weekdays: 1 Monday … 7 Sunday. */
  readonly weekdays: readonly number[];
  /** Local wall-clock seconds of day, America/Toronto. */
  readonly startSecs: number;
  readonly endSecs: number;
  /** Inclusive. */
  readonly firstDate: Temporal.PlainDate;
  readonly lastDate: Temporal.PlainDate;
  /** 1 weekly, 2 every second week, … counted from the week (Monday) of firstDate. */
  readonly intervalWeeks: number;
  readonly exdates: readonly Temporal.PlainDate[];
  readonly kind: 'class' | 'exam' | 'custom';
}

/** Inclusive date range. */
export interface DateRange {
  readonly start: Temporal.PlainDate;
  readonly end: Temporal.PlainDate;
}

/** Academic calendar shape; the data is milestone M2 (`academic-calendar.json`). */
export interface AcademicCalendar {
  /** Dates on which alerts may be sent at all (term, including its exam period). */
  readonly terms: readonly DateRange[];
  /** Days with no alerts inside a term. */
  readonly closures: readonly (DateRange & {
    readonly reason: 'holiday' | 'reading_week' | 'other';
  })[];
}

/** The student's own skips and pause (§2.4 #8). */
export interface DayOverrides {
  /** itemId null skips the whole day. */
  readonly skips: readonly { readonly date: Temporal.PlainDate; readonly itemId: string | null }[];
  /** No alerts before this date; alerts resume on it. Null when not paused. */
  readonly pausedUntil: Temporal.PlainDate | null;
}

const cmp = (a: Temporal.PlainDate, b: Temporal.PlainDate) => Temporal.PlainDate.compare(a, b);
const within = (d: Temporal.PlainDate, r: DateRange) => cmp(d, r.start) >= 0 && cmp(d, r.end) <= 0;
const mondayOf = (d: Temporal.PlainDate) => d.subtract({ days: d.dayOfWeek - 1 });

function occursOn(item: ScheduleItem, date: Temporal.PlainDate): boolean {
  if (!item.weekdays.includes(date.dayOfWeek)) return false;
  if (!within(date, { start: item.firstDate, end: item.lastDate })) return false;
  if (item.exdates.some((d) => d.equals(date))) return false;
  const weeks = mondayOf(item.firstDate).until(mondayOf(date)).days / 7;
  return weeks % Math.max(1, item.intervalWeeks) === 0;
}

/**
 * §5.2 step 1: the items on `date`, sorted by start. Nothing outside every term, on a
 * closure (holiday, reading week), on a skipped day, or while paused.
 */
export function itemsOn(
  date: Temporal.PlainDate,
  items: readonly ScheduleItem[],
  calendar: AcademicCalendar,
  overrides: DayOverrides,
): ScheduleItem[] {
  if (!calendar.terms.some((t) => within(date, t))) return [];
  if (calendar.closures.some((c) => within(date, c))) return [];
  if (overrides.pausedUntil !== null && cmp(date, overrides.pausedUntil) < 0) return [];
  const skips = overrides.skips.filter((s) => s.date.equals(date));
  if (skips.some((s) => s.itemId === null)) return [];
  return items
    .filter((i) => occursOn(i, date) && !skips.some((s) => s.itemId === i.id))
    .sort((a, b) => a.startSecs - b.startSecs || a.endSecs - b.endSecs);
}

export interface CampusBlock {
  readonly items: readonly ScheduleItem[];
  /** Gets the outbound commute. */
  readonly first: ScheduleItem;
  /** Ends last; gets the return trip. */
  readonly last: ScheduleItem;
}

/**
 * §5.2 step 2: consecutive items whose gap is under `homeGapMin` stay in one block. The gap
 * is measured from the latest end so far, so a class inside a longer one does not split it.
 */
export function campusBlocks(items: readonly ScheduleItem[], homeGapMin: number): CampusBlock[] {
  const sorted = [...items].sort((a, b) => a.startSecs - b.startSecs || a.endSecs - b.endSecs);
  const blocks: { items: ScheduleItem[]; first: ScheduleItem; last: ScheduleItem }[] = [];
  for (const item of sorted) {
    const cur = blocks[blocks.length - 1];
    if (cur && item.startSecs - cur.last.endSecs < homeGapMin * 60) {
      cur.items.push(item);
      if (item.endSecs >= cur.last.endSecs) cur.last = item;
    } else {
      blocks.push({ items: [item], first: item, last: item });
    }
  }
  return blocks;
}
