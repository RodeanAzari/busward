import { TodayResponse } from '@busward/shared';
import { describe, expect, it } from 'vitest';
import { at, item, outbound, returnTrip, todayResponse } from './fixtures';
import { viewCommute, weatherText } from './view-model';

// GET /v1/today `weather` (added 2026-12-08, P2-5): walking minutes the server added for rain or
// snow in the forecast. Optional so answers from older servers still parse.

describe('weather in GET /v1/today', () => {
  it('parses with the field missing, null or a buffer; refuses nonsense', () => {
    const base = todayResponse([outbound()]);
    const withField = (v: unknown) =>
      TodayResponse.parse({ ...base, commutes: [{ ...outbound(), weather: v }] });
    expect(TodayResponse.parse(base).commutes[0]?.weather).toBeUndefined();
    expect(withField(null).commutes[0]?.weather).toBeNull();
    expect(withField({ precip: 'snow', extra_min: 2 }).commutes[0]?.weather).toEqual({
      precip: 'snow',
      extra_min: 2,
    });
    expect(() => withField({ precip: 'hail', extra_min: 2 })).toThrow();
    expect(() => withField({ precip: 'snow', extra_min: 0 })).toThrow();
    expect(() => withField({ precip: 'snow', extra_min: 1.5 })).toThrow();
  });

  it('reaches the outbound view; never a trip home', () => {
    const now = at('13:20');
    const snow = { precip: 'snow', extra_min: 2 } as const;
    expect(viewCommute(outbound({ weather: snow }), [item], now).weather).toEqual(snow);
    expect(viewCommute(outbound(), [item], now).weather).toBeNull();
    expect(viewCommute(returnTrip({ weather: snow }), [item], now).weather).toBeNull();
  });
});

describe('weatherText', () => {
  it('names the minutes and what falls, with "about"', () => {
    expect(weatherText({ precip: 'snow', extra_min: 2 })).toBe(
      'Leave time includes about 2 min more walking for snow',
    );
    expect(weatherText({ precip: 'freezing', extra_min: 3 })).toBe(
      'Leave time includes about 3 min more walking for freezing rain',
    );
    expect(weatherText({ precip: 'rain', extra_min: 1 })).toBe(
      'Leave time includes about 1 min more walking for rain',
    );
  });
  it('nothing without a buffer', () => {
    expect(weatherText(null)).toBeNull();
  });
});
