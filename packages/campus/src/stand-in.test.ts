import { describe, expect, it } from 'vitest';
import { loadStandInStops, parseStandInStops } from './stand-in.ts';

describe('stand-in campus stops', () => {
  it('loads the committed file', () => {
    const stops = loadStandInStops();
    expect(stops.length).toBe(13);
    expect(stops[0]).toEqual({ stopId: 'NATSCI', walkMin: 3 });
  });

  it('walk minutes follow §4.5 (distance x 1.3 / 80, rounded up) in the committed file', async () => {
    const { readFileSync } = await import('node:fs');
    const raw = JSON.parse(
      readFileSync(new URL('../../../data/campus/stand-in-stops.json', import.meta.url), 'utf8'),
    ) as { stops: { distance_m: number; walk_minutes: number }[] };
    for (const s of raw.stops) expect(s.walk_minutes).toBe(Math.ceil((s.distance_m * 1.3) / 80));
  });

  it('refuses a file claiming to be verified, or with duplicates', () => {
    const base = {
      note: '',
      campus_id: 'x',
      stops: [{ stop_id: 'A', name: 'a', distance_m: 1, walk_minutes: 1 }],
    };
    expect(() => parseStandInStops({ ...base, verified: true })).toThrow();
    expect(() =>
      parseStandInStops({ ...base, verified: false, stops: [...base.stops, ...base.stops] }),
    ).toThrow(/duplicate/);
  });
});
