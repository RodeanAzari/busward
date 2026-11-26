import { describe, expect, it } from 'vitest';
import { SettingsResponse, SettingsUpdate } from '../../../../packages/shared/src/api';
import { arriveBufferMinutes as b, settingsWithBuffer } from './arrive-buffer';

const current = SettingsResponse.parse({
  arrive_buffer_min: 10,
  heads_up_min: 10,
  home_gap_min: 180,
  quiet_hours: { start_secs: 82_800, end_secs: 25_200 },
  show_class_names: false,
  paused_until: '2027-02-20',
});

describe('arriveBufferMinutes bounds', () => {
  // The server is the spec: every value the stepper reaches must be one the API accepts.
  const accepts = (arrive_buffer_min: number) =>
    SettingsUpdate.safeParse({ ...settingsWithBuffer(current, 0), arrive_buffer_min }).success;

  it('the server accepts both bounds and rejects one minute past each', () => {
    expect(accepts(b.min)).toBe(true);
    expect(accepts(b.max)).toBe(true);
    expect(accepts(b.min - 1)).toBe(false);
    expect(accepts(b.max + 1)).toBe(false);
  });

  it('the server default (10, §5.1) is reachable by stepping', () => {
    expect((10 - b.min) % b.step).toBe(0);
  });
});

describe('settingsWithBuffer', () => {
  it('sends nothing when the buffer did not change', () => {
    expect(settingsWithBuffer(current, 10)).toBeNull();
  });

  it('changes only the buffer and keeps every other setting as the server gave it', () => {
    expect(settingsWithBuffer(current, 15)).toEqual({
      arrive_buffer_min: 15,
      heads_up_min: 10,
      home_gap_min: 180,
      quiet_hours: { start_secs: 82_800, end_secs: 25_200 },
      show_class_names: false,
    });
  });

  it('is a body PUT /v1/settings accepts (no paused_until: the schema is strict)', () => {
    const body = settingsWithBuffer(current, 0);
    expect(body).not.toBeNull();
    expect(SettingsUpdate.safeParse(body).success).toBe(true);
    expect(body).not.toHaveProperty('paused_until');
  });
});
