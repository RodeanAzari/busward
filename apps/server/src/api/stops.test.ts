import { describe, expect, it } from 'vitest';
import { stopsVersionFor } from './stops.ts';

const v = (id: number, start: string, end: string, loaded = '2026-11-01T00:00:00Z') => ({
  id,
  feedVersion: `v${String(id)}`,
  start: Temporal.PlainDate.from(start),
  end: Temporal.PlainDate.from(end),
  loadedAt: Temporal.Instant.from(loaded),
});
const day = (d: string) => Temporal.PlainDate.from(d);

describe('stopsVersionFor', () => {
  const current = v(1, '2026-09-01', '2026-11-28');
  const next = v(2, '2026-11-29', '2027-02-06');
  const later = v(3, '2027-02-07', '2027-04-30');

  it('uses the version in force, even when a newer one is loaded', () => {
    expect(stopsVersionFor([current, next, later], day('2026-11-25'))?.id).toBe(1);
  });

  it('falls back to the next version to start when none is in force', () => {
    expect(stopsVersionFor([later, next], day('2026-11-25'))?.id).toBe(2);
  });

  it('ignores versions that have ended', () => {
    expect(stopsVersionFor([current], day('2026-11-29'))).toBeNull();
    expect(stopsVersionFor([current, later], day('2026-11-29'))?.id).toBe(3);
  });

  it('of two upcoming versions starting the same day, takes the later load', () => {
    const reloaded = v(4, '2026-11-29', '2027-02-06', '2026-11-20T00:00:00Z');
    expect(stopsVersionFor([reloaded, next], day('2026-11-25'))?.id).toBe(4);
    expect(stopsVersionFor([next, reloaded], day('2026-11-25'))?.id).toBe(4);
  });

  it('returns null with nothing loaded', () => {
    expect(stopsVersionFor([], day('2026-11-25'))).toBeNull();
  });
});
