import type { SettingsResponse, SettingsUpdate } from '@busward/shared';
import { formatClock, parseStartTime, type ClockResult } from '../class-entry/clock';

// The Settings tab form (11-settings) and the PUT /v1/settings body it makes. PUT replaces
// every setting, so fields the screen does not show (home_gap_min) are sent back as the server
// gave them, and `paused_until` (its own endpoint) is never sent.

/** `heads_up_min` (§5.1, default 10). Bounds match SettingsUpdate (1–60); a test checks. */
export const headsUpMinutes = { min: 1, max: 60, step: 1 } as const;

export interface SettingsForm {
  arriveBuffer: number;
  headsUp: number;
  showClassNames: boolean;
  quietOn: boolean;
  /** As typed ("11pm", "7:00 am"); parsed when saving. */
  quietStart: string;
  quietEnd: string;
  /** Not shown; kept so the PUT does not change it. */
  homeGap: number;
}

/** Quiet hours used when the student turns them on and none were set. */
export const DEFAULT_QUIET = { start_secs: 23 * 3600, end_secs: 7 * 3600 } as const;

export function formFromSettings(s: SettingsResponse): SettingsForm {
  const quiet = s.quiet_hours ?? DEFAULT_QUIET;
  return {
    arriveBuffer: s.arrive_buffer_min,
    headsUp: s.heads_up_min,
    showClassNames: s.show_class_names,
    quietOn: s.quiet_hours !== null,
    quietStart: formatClock(quiet.start_secs),
    quietEnd: formatClock(quiet.end_secs),
    homeGap: s.home_gap_min,
  };
}

export type QuietError = 'time_required' | 'time_invalid' | 'same_times';

export interface QuietCheck {
  start: ClockResult;
  end: ClockResult;
  startError: QuietError | undefined;
  endError: QuietError | undefined;
}

const clockError = (r: ClockResult): QuietError | undefined =>
  r.ok ? undefined : r.reason === 'empty' ? 'time_required' : 'time_invalid';

/**
 * Quiet hours as typed. They may wrap midnight (11 pm to 7 am); start and end must differ.
 * Both are read as start-of-day times (0–86 399), as the server stores them, so "12 am" is 0.
 */
export function checkQuietHours(form: Pick<SettingsForm, 'quietStart' | 'quietEnd'>): QuietCheck {
  const start = parseStartTime(form.quietStart);
  const end = parseStartTime(form.quietEnd);
  const startError = clockError(start);
  let endError = clockError(end);
  if (start.ok && end.ok && start.secs === end.secs) endError = 'same_times';
  return { start, end, startError, endError };
}

export type SettingsCheck = { ok: true; body: SettingsUpdate } | { ok: false };

/** The PUT body, or not ok when quiet hours are on and not valid. */
export function settingsFromForm(form: SettingsForm): SettingsCheck {
  let quiet: SettingsUpdate['quiet_hours'] = null;
  if (form.quietOn) {
    const q = checkQuietHours(form);
    if (!q.start.ok || !q.end.ok || q.startError !== undefined || q.endError !== undefined) {
      return { ok: false };
    }
    quiet = { start_secs: q.start.secs, end_secs: q.end.secs };
  }
  return {
    ok: true,
    body: {
      arrive_buffer_min: form.arriveBuffer,
      heads_up_min: form.headsUp,
      home_gap_min: form.homeGap,
      quiet_hours: quiet,
      show_class_names: form.showClassNames,
    },
  };
}

/** Whether saving would change anything the server holds. Unparsable input counts as a change. */
export function isDirty(form: SettingsForm, saved: SettingsResponse): boolean {
  const checked = settingsFromForm(form);
  if (!checked.ok) return true;
  const b = checked.body;
  return (
    b.arrive_buffer_min !== saved.arrive_buffer_min ||
    b.heads_up_min !== saved.heads_up_min ||
    b.home_gap_min !== saved.home_gap_min ||
    b.show_class_names !== saved.show_class_names ||
    b.quiet_hours?.start_secs !== saved.quiet_hours?.start_secs ||
    b.quiet_hours?.end_secs !== saved.quiet_hours?.end_secs
  );
}
