// The one place time zones and service days are handled (CLAUDE.md §4.2, §8).
// Uses the built-in Temporal API (Node 26); see DECISIONS.md 2026-11-25.

/** All transit math is in this zone, never the device or server zone. */
export const TRANSIT_TZ = 'America/Toronto';

/** Injected everywhere engine code needs "now", so tests and replay control time. */
export type Clock = () => Temporal.Instant;
export const systemClock: Clock = () => Temporal.Now.instant();

/**
 * The instant a service day's times count from: noon minus 12 hours, local time (GTFS
 * reference). On DST change days this is 23:00 or 01:00, not midnight, so a "25:39:00" stop
 * time still lands on the right wall-clock time.
 */
export function serviceDayOrigin(date: Temporal.PlainDate): Temporal.Instant {
  return date
    .toZonedDateTime({ timeZone: TRANSIT_TZ, plainTime: new Temporal.PlainTime(12) })
    .toInstant()
    .subtract({ hours: 12 });
}

/** A GTFS time (seconds, may exceed 24 h) on a service date, as an instant. */
export function serviceTimeToInstant(date: Temporal.PlainDate, seconds: number): Temporal.Instant {
  return serviceDayOrigin(date).add({ seconds });
}

/** The calendar date in the transit zone at an instant. */
export function transitDate(at: Temporal.Instant): Temporal.PlainDate {
  return at.toZonedDateTimeISO(TRANSIT_TZ).toPlainDate();
}
