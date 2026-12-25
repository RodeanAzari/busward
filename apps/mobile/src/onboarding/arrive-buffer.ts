import type { SettingsResponse, SettingsUpdate } from '@busward/shared';

/**
 * "Arrive early by" on Check your classes (`arrive_buffer_min`, CLAUDE.md §5.1, default 10).
 * Bounds match the server's SettingsUpdate schema (0–60); a test keeps them in step. Steps of
 * 5: a buffer is a rough margin, and 1-minute steps would take many presses from 10.
 */
export const arriveBufferMinutes = { min: 0, max: 60, step: 5 } as const;

/**
 * The PUT /v1/settings body that changes only the buffer, or null when nothing changed (no
 * request). PUT replaces every setting, so the others are sent back as the server gave them;
 * `paused_until` is read-only here (it has its own endpoint) and must not be sent.
 */
export function settingsWithBuffer(
  current: SettingsResponse,
  buffer: number,
): SettingsUpdate | null {
  if (current.arrive_buffer_min === buffer) return null;
  return {
    arrive_buffer_min: buffer,
    heads_up_min: current.heads_up_min,
    home_gap_min: current.home_gap_min,
    quiet_hours: current.quiet_hours,
    show_class_names: current.show_class_names,
  };
}
