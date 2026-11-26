import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PauseRequest } from '../../../../packages/shared/src/api';
import { checkPauseDate, isPaused, MAX_PAUSE_DAYS, PAUSE_PRESETS } from './pause';

const today = '2026-11-26';

describe('checkPauseDate', () => {
  it('needs a date after today (the server refuses today: alerts resume on the date)', () => {
    expect(checkPauseDate('2026-11-26', today)).toEqual({ ok: false, reason: 'not_after_today' });
    expect(checkPauseDate('2026-11-25', today)).toEqual({ ok: false, reason: 'not_after_today' });
    expect(checkPauseDate('2026-11-27', today)).toEqual({ ok: true, until: '2026-11-27' });
  });

  it(`allows up to ${String(MAX_PAUSE_DAYS)} days ahead, not one more`, () => {
    // 2026-11-26 + 400 days = 2027-12-31.
    expect(checkPauseDate('2027-12-31', today)).toEqual({ ok: true, until: '2027-12-31' });
    expect(checkPauseDate('2028-01-01', today)).toEqual({ ok: false, reason: 'too_far' });
  });

  it('rejects text that is not a real date, and trims spaces', () => {
    for (const bad of ['', '2027-02-29', '2027-2-1', 'next week', '2027-13-01']) {
      expect(checkPauseDate(bad, today)).toEqual({ ok: false, reason: 'invalid' });
    }
    expect(checkPauseDate(' 2026-12-01 ', today)).toEqual({ ok: true, until: '2026-12-01' });
  });

  it('every accepted date is a valid request body', () => {
    const r = checkPauseDate('2026-12-01', today);
    expect(r.ok && PauseRequest.safeParse({ until: r.until }).success).toBe(true);
  });

  it('every preset is accepted', () => {
    for (const days of PAUSE_PRESETS) expect(days).toBeGreaterThanOrEqual(1);
    for (const days of PAUSE_PRESETS) expect(days).toBeLessThanOrEqual(MAX_PAUSE_DAYS);
  });

  it('uses the server limit', () => {
    const server = readFileSync(
      new URL('../../../server/src/api/settings.ts', import.meta.url),
      'utf8',
    );
    expect(server).toContain(`const MAX_PAUSE_DAYS = ${String(MAX_PAUSE_DAYS)};`);
  });
});

describe('isPaused', () => {
  it('is paused only before the resume date', () => {
    expect(isPaused(null, today)).toBe(false);
    expect(isPaused('2026-11-27', today)).toBe(true);
    expect(isPaused('2026-11-26', today)).toBe(false); // alerts resume today
    expect(isPaused('2026-11-01', today)).toBe(false); // an old pause the server still holds
  });
});
