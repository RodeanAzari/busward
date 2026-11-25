// Which services run on a date, and which loaded feed version applies to a date (CLAUDE.md §4.1, §4.2).

export interface CalendarRule {
  serviceId: string;
  /** Monday first, as in calendar.txt. */
  days: readonly [boolean, boolean, boolean, boolean, boolean, boolean, boolean];
  start: Temporal.PlainDate;
  end: Temporal.PlainDate;
}

export interface CalendarException {
  serviceId: string;
  date: Temporal.PlainDate;
  /** 1 = service added on this date, 2 = service removed. */
  type: 1 | 2;
}

const within = (d: Temporal.PlainDate, start: Temporal.PlainDate, end: Temporal.PlainDate) =>
  Temporal.PlainDate.compare(d, start) >= 0 && Temporal.PlainDate.compare(d, end) <= 0;

/** service_ids running on `date`: the weekday rule inside its date range, then the exceptions. */
export function servicesOn(
  date: Temporal.PlainDate,
  rules: readonly CalendarRule[],
  exceptions: readonly CalendarException[],
): Set<string> {
  const out = new Set<string>();
  for (const r of rules) {
    if (r.days[date.dayOfWeek - 1] === true && within(date, r.start, r.end)) out.add(r.serviceId);
  }
  for (const e of exceptions) {
    if (!e.date.equals(date)) continue;
    if (e.type === 1) out.add(e.serviceId);
    else out.delete(e.serviceId);
  }
  return out;
}

export interface FeedVersionSpan {
  id: number;
  start: Temporal.PlainDate;
  end: Temporal.PlainDate;
  loadedAt: Temporal.Instant;
}

/**
 * The version in force on `date`: of those whose feed_info range covers it, the most recently
 * loaded. LTC publishes the next schedule weeks early, so the newest version is often not the
 * one in force today. Null when no loaded version covers the date.
 */
export function versionFor<V extends FeedVersionSpan>(
  versions: readonly V[],
  date: Temporal.PlainDate,
): V | null {
  let best: V | null = null;
  for (const v of versions) {
    if (!within(date, v.start, v.end)) continue;
    if (best === null || Temporal.Instant.compare(v.loadedAt, best.loadedAt) > 0) best = v;
  }
  return best;
}
