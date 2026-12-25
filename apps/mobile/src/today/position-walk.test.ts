import { TodayResponse } from '@busward/shared';
import { describe, expect, it } from 'vitest';
import { at, item, outbound, returnTrip, todayResponse } from './fixtures';
import { positionWalkText, viewCommute } from './view-model';

// GET /v1/today `position_walk_min` (added 2026-12-07): walk minutes from the position the
// phone sent in the trip window, else null. Optional so answers from older servers still parse.

describe('position_walk_min in GET /v1/today', () => {
  it('parses with the field missing, null or a number', () => {
    const base = todayResponse([outbound()]);
    const withField = (v: unknown) =>
      TodayResponse.parse({ ...base, commutes: [{ ...outbound(), position_walk_min: v }] });
    expect(TodayResponse.parse(base).commutes[0]?.position_walk_min).toBeUndefined();
    expect(withField(null).commutes[0]?.position_walk_min).toBeNull();
    expect(withField(6).commutes[0]?.position_walk_min).toBe(6);
    // The server sends whole minutes (walkMinutes rounds up), so a fraction is refused.
    expect(() => withField(5.4)).toThrow();
    expect(() => withField(-1)).toThrow();
    expect(() => withField('6')).toThrow();
  });

  it('reaches the outbound view; never a trip home', () => {
    const now = at('13:20');
    expect(viewCommute(outbound({ position_walk_min: 6 }), [item], now).positionWalkMin).toBe(6);
    expect(viewCommute(outbound({ position_walk_min: null }), [item], now).positionWalkMin).toBe(
      null,
    );
    expect(viewCommute(outbound(), [item], now).positionWalkMin).toBeNull();
    expect(viewCommute(returnTrip({ position_walk_min: 6 }), [item], now).positionWalkMin).toBe(
      null,
    );
  });
});

describe('positionWalkText', () => {
  it('says "about", in whole minutes rounded up', () => {
    expect(positionWalkText(6)).toBe('You’re about 6 min from your stop');
    expect(positionWalkText(5.1)).toBe('You’re about 6 min from your stop');
    expect(positionWalkText(0.5)).toBe('You’re about 1 min from your stop');
  });

  it('under half a minute reads as at the stop', () => {
    expect(positionWalkText(0)).toBe('You’re at your stop, or very close');
    expect(positionWalkText(0.49)).toBe('You’re at your stop, or very close');
  });

  it('says nothing without a usable number', () => {
    expect(positionWalkText(null)).toBeNull();
    expect(positionWalkText(-1)).toBeNull();
    expect(positionWalkText(Number.NaN)).toBeNull();
  });
});
