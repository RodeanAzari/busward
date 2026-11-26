import { describe, expect, it } from 'vitest';
import { SettingsResponse, SettingsUpdate } from '../../../../packages/shared/src/api';
import {
  checkQuietHours,
  formFromSettings,
  headsUpMinutes,
  isDirty,
  settingsFromForm,
} from './form';

const saved = SettingsResponse.parse({
  arrive_buffer_min: 10,
  heads_up_min: 10,
  home_gap_min: 240,
  quiet_hours: { start_secs: 82_800, end_secs: 25_200 }, // 11 pm to 7 am
  show_class_names: false,
  paused_until: '2026-12-01',
});

describe('settings form ↔ SettingsUpdate', () => {
  it('round-trips the saved settings unchanged, and is not dirty', () => {
    const form = formFromSettings(saved);
    const r = settingsFromForm(form);
    expect(r).toEqual({
      ok: true,
      body: {
        arrive_buffer_min: 10,
        heads_up_min: 10,
        home_gap_min: 240,
        quiet_hours: { start_secs: 82_800, end_secs: 25_200 },
        show_class_names: false,
      },
    });
    expect(isDirty(form, saved)).toBe(false);
  });

  it('never sends paused_until (PUT is a strict object; the pause has its own endpoint)', () => {
    const r = settingsFromForm(formFromSettings(saved));
    expect(r.ok && SettingsUpdate.safeParse(r.body).success).toBe(true);
    expect(r.ok && 'paused_until' in r.body).toBe(false);
  });

  it('keeps home_gap_min, which the screen does not show', () => {
    const r = settingsFromForm({ ...formFromSettings(saved), arriveBuffer: 15 });
    expect(r.ok && r.body.home_gap_min).toBe(240);
  });

  it('class names on the lock screen default to off and save as set (§5.4)', () => {
    const off = SettingsResponse.parse({ ...saved, show_class_names: false });
    expect(formFromSettings(off).showClassNames).toBe(false);
    const r = settingsFromForm({ ...formFromSettings(off), showClassNames: true });
    expect(r.ok && r.body.show_class_names).toBe(true);
    expect(isDirty({ ...formFromSettings(off), showClassNames: true }, off)).toBe(true);
  });

  it('turning quiet hours off sends null; on with no saved hours offers 11 pm to 7 am', () => {
    const r = settingsFromForm({ ...formFromSettings(saved), quietOn: false });
    expect(r.ok && r.body.quiet_hours).toBeNull();
    const none = SettingsResponse.parse({ ...saved, quiet_hours: null });
    const form = formFromSettings(none);
    expect(form.quietOn).toBe(false);
    const on = settingsFromForm({ ...form, quietOn: true });
    expect(on.ok && on.body.quiet_hours).toEqual({ start_secs: 82_800, end_secs: 25_200 });
  });
});

describe('quiet hours', () => {
  it('may wrap midnight, and midnight itself is 0', () => {
    const q = checkQuietHours({ quietStart: '12 am', quietEnd: '6:30 am' });
    expect(q.start).toMatchObject({ ok: true, secs: 0 });
    expect(q.end).toMatchObject({ ok: true, secs: 6 * 3600 + 1800 });
    expect(q.endError).toBeUndefined();
  });

  it('rejects equal start and end, as the server does', () => {
    const form = { ...formFromSettings(saved), quietStart: '10 pm', quietEnd: '22:00' };
    expect(checkQuietHours(form).endError).toBe('same_times');
    expect(settingsFromForm(form)).toEqual({ ok: false });
    expect(
      SettingsUpdate.safeParse({
        arrive_buffer_min: 10,
        heads_up_min: 10,
        home_gap_min: 180,
        quiet_hours: { start_secs: 79_200, end_secs: 79_200 },
        show_class_names: false,
      }).success,
    ).toBe(false);
  });

  it('flags empty and unreadable times', () => {
    const q = checkQuietHours({ quietStart: '', quietEnd: '25:00' });
    expect(q.startError).toBe('time_required');
    expect(q.endError).toBe('time_invalid');
  });

  it('ignores quiet-hours text while they are off', () => {
    const form = { ...formFromSettings(saved), quietOn: false, quietStart: 'nonsense' };
    expect(settingsFromForm(form).ok).toBe(true);
  });

  it('counts unreadable input as unsaved, so Save stays offered', () => {
    expect(isDirty({ ...formFromSettings(saved), quietEnd: 'x' }, saved)).toBe(true);
  });

  it('notices a changed quiet time', () => {
    expect(isDirty({ ...formFromSettings(saved), quietEnd: '8:00 am' }, saved)).toBe(true);
  });
});

describe('headsUpMinutes bounds', () => {
  const accepts = (heads_up_min: number) => {
    const r = settingsFromForm(formFromSettings(saved));
    return r.ok && SettingsUpdate.safeParse({ ...r.body, heads_up_min }).success;
  };
  it('the server accepts both bounds and rejects one past each', () => {
    expect(accepts(headsUpMinutes.min)).toBe(true);
    expect(accepts(headsUpMinutes.max)).toBe(true);
    expect(accepts(headsUpMinutes.min - 1)).toBe(false);
    expect(accepts(headsUpMinutes.max + 1)).toBe(false);
  });
});
