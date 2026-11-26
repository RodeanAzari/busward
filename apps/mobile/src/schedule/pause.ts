import { addDays, isIsoDate } from '../class-entry/dates';

// "Pause until <date>" (CLAUDE.md §2.4 item 8). Alerts stop now and start again on the date.
// The server takes a date after today and at most 400 days ahead (apps/server/src/api/
// settings.ts); a test keeps MAX_PAUSE_DAYS in step with it.

export const MAX_PAUSE_DAYS = 400;

/** Quick choices on the pause sheet, in days from today. */
export const PAUSE_PRESETS = [1, 7, 14] as const;

export type PauseCheck =
  { ok: true; until: string } | { ok: false; reason: 'invalid' | 'not_after_today' | 'too_far' };

/** Check a typed date before sending it. */
export function checkPauseDate(text: string, today: string): PauseCheck {
  const until = text.trim();
  if (!isIsoDate(until)) return { ok: false, reason: 'invalid' };
  if (until <= today) return { ok: false, reason: 'not_after_today' };
  if (until > addDays(today, MAX_PAUSE_DAYS)) return { ok: false, reason: 'too_far' };
  return { ok: true, until };
}

/**
 * Whether alerts are paused today. The server keeps a past `paused_until` until it is changed,
 * and alerts resume on that date, so a date of today or earlier is not paused.
 */
export function isPaused(pausedUntil: string | null, today: string): boolean {
  return pausedUntil !== null && pausedUntil > today;
}
