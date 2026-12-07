import { describe, expect, it } from 'vitest';
import type { Stop } from '../api/stop-search';
import type { LocationPermission } from '../location/consent';
import {
  locateForNearMe,
  NEAR_LIMIT,
  NEAR_MAX_M,
  nearestStops,
  nearMeStep,
  prefillWalk,
  type NearMeDeps,
} from './near';

// CLAUDE.md §2.3 step 2 ("stops near me" computed on the device), §4.2 (separate stop IDs per
// direction are never merged), §4.5 (walk = straight line × 1.3 ÷ 80 m/min, rounded up), §8
// (ask at the moment of need), §5.5 spirit (never nag; usable when refused).

// Real stops from data/fixtures/ltc/2026-11-25 (stops.txt).
const stop = (stop_id: string, code: string, name: string, lat: number, lon: number): Stop => ({
  stop_id,
  code,
  name,
  lat,
  lon,
});
const RICHCHE1 = stop(
  'RICHCHE1',
  '1464',
  'Richmond at Cheapside NB - #1464',
  43.001527,
  -81.256205,
);
const RICHCHE2 = stop('RICHCHE2', '1465', 'Richmond at Cheapside SB - #1465', 43.001785, -81.25651);
const RICHGRO1 = stop(
  'RICHGRO1',
  '1476',
  'Richmond at Grosvenor NB - #1476',
  43.000039,
  -81.255383,
);
const RICHGRO2 = stop(
  'RICHGRO2',
  '1477',
  'Richmond at Grosvenor SB - #1477',
  42.999325,
  -81.255246,
);
const RICHJAM1 = stop(
  'RICHJAM1',
  '1486',
  'Richmond at St. James NB - #1486',
  42.997499,
  -81.254137,
);
const RICHHUR1 = stop('RICHHUR1', '1481', 'Richmond at Huron NB - #1481', 43.007342, -81.259406);
const KINGRICH = stop('KINGRICH', '1086', 'King at Richmond EB - #1086', 42.9826, -81.2486);
const ALUMHAL1 = stop('ALUMHAL1', '141', 'Alumni Hall EB - #141', 43.006041, -81.274944);
const ALL = [KINGRICH, ALUMHAL1, RICHHUR1, RICHJAM1, RICHGRO2, RICHGRO1, RICHCHE2, RICHCHE1];

// Standing on the corner of Richmond and Cheapside, by the northbound stop.
const here = { lat: 43.0016, lon: -81.2563 };
const ids = (r: ReturnType<typeof nearestStops>) => r.map((n) => n.stop.stop_id);
/** The single row, failing the test if there is not exactly one. */
const only = (r: ReturnType<typeof nearestStops>) => {
  const [first] = r;
  if (r.length !== 1 || first === undefined)
    throw new Error(`expected one row, got ${String(r.length)}`);
  return first;
};

/** Metres per degree of latitude near London, Ontario (for placing test points exactly). */
const M_PER_DEG_LAT = 111_132;

describe('nearestStops', () => {
  it('ranks nearest first and leaves out stops past 1 km', () => {
    const r = nearestStops(ALL, here);
    // King at Richmond is about 2.2 km south, Alumni Hall about 1.6 km west: both left out.
    expect(ids(r)).toEqual([
      'RICHCHE1',
      'RICHCHE2',
      'RICHGRO1',
      'RICHGRO2',
      'RICHJAM1',
      'RICHHUR1',
    ]);
    const d = r.map((n) => n.distanceM);
    expect(d).toEqual([...d].sort((a, b) => a - b));
  });

  it('keeps both directions of one corner as separate rows (§4.2)', () => {
    const r = nearestStops([RICHCHE1, RICHCHE2], here);
    expect(ids(r)).toEqual(['RICHCHE1', 'RICHCHE2']);
  });

  it('keeps stops at identical coordinates separate, ordered by name then id', () => {
    const a = { ...RICHCHE2, stop_id: 'Z_SB', name: 'Same pole B' };
    const b = { ...RICHCHE2, stop_id: 'A_SB', name: 'Same pole B' };
    const c = { ...RICHCHE2, stop_id: 'M_NB', name: 'Same pole A' };
    const r = nearestStops([a, b, c], here);
    expect(ids(r)).toEqual(['M_NB', 'A_SB', 'Z_SB']);
    expect(new Set(r.map((n) => n.distanceM)).size).toBe(1);
    // Input order does not change the answer.
    expect(ids(nearestStops([c, b, a], here))).toEqual(['M_NB', 'A_SB', 'Z_SB']);
  });

  it('includes a stop just inside 1 km and drops one just past it', () => {
    const at = (m: number, id: string) => stop(id, id, id, here.lat + m / M_PER_DEG_LAT, here.lon);
    const inside = at(999, 'IN');
    const outside = at(1001, 'OUT');
    const r = nearestStops([outside, inside], here);
    expect(ids(r)).toEqual(['IN']);
    expect(only(r).distanceM).toBeLessThanOrEqual(NEAR_MAX_M);
    expect(ids(nearestStops([inside], here, NEAR_LIMIT, 998))).toEqual([]);
  });

  it('shows at most eight', () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      stop(
        `S${String(i).padStart(2, '0')}`,
        String(i),
        `Stop ${String(i)}`,
        here.lat + (i * 10) / M_PER_DEG_LAT,
        here.lon,
      ),
    );
    const r = nearestStops(many, here);
    expect(r).toHaveLength(NEAR_LIMIT);
    expect(NEAR_LIMIT).toBe(8);
    expect(ids(r)).toEqual(['S00', 'S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07']);
  });

  it('returns nothing for an empty list, or when no stop is near', () => {
    expect(nearestStops([], here)).toEqual([]);
    expect(nearestStops([KINGRICH, ALUMHAL1], here)).toEqual([]);
    expect(nearestStops(ALL, here, 0)).toEqual([]);
  });

  it('estimates the walk as straight line × 1.3 ÷ 80 m/min, rounded up (§4.5)', () => {
    // 400 m north: 400 × 1.3 / 80 = 6.5, so 7 min.
    const s400 = stop('N400', '1', 'North 400', here.lat + 400 / M_PER_DEG_LAT, here.lon);
    const n = only(nearestStops([s400], here));
    expect(n.distanceM).toBeCloseTo(400, -1);
    expect(n.walkMin).toBe(7);
    // Standing at the stop: no walk.
    expect(only(nearestStops([{ ...RICHCHE1, lat: here.lat, lon: here.lon }], here)).walkMin).toBe(
      0,
    );
    // Richmond at Huron, about 690 m away: 690 × 1.3 / 80 = 11.2, so 12.
    const h = only(nearestStops([RICHHUR1], here));
    expect(h.distanceM).toBeGreaterThan(670);
    expect(h.distanceM).toBeLessThan(710);
    expect(h.walkMin).toBe(12);
  });
});

describe('prefillWalk', () => {
  it('uses the estimate, kept inside the stepper bounds (0–60)', () => {
    expect(prefillWalk(7)).toBe(7);
    expect(prefillWalk(0)).toBe(0);
    expect(prefillWalk(75)).toBe(60);
    expect(prefillWalk(-1)).toBe(0);
  });
});

describe('nearMeStep', () => {
  it('reads the position when allowed, asks when the phone can, stops when it cannot', () => {
    expect(nearMeStep('granted')).toBe('locate');
    expect(nearMeStep('undetermined')).toBe('ask');
    expect(nearMeStep('denied')).toBe('ask');
    expect(nearMeStep('blocked')).toBe('blocked');
  });
});

/** Fakes recording which platform calls were made. */
function deps(o: {
  permission: LocationPermission;
  answer?: LocationPermission;
  current?: 'ok' | 'reject' | 'hang';
  last?: 'ok' | 'null' | 'reject';
  timesOut?: boolean;
}) {
  const calls: string[] = [];
  const d: NearMeDeps = {
    getPermission: () => {
      calls.push('get');
      return Promise.resolve(o.permission);
    },
    requestPermission: () => {
      calls.push('request');
      return Promise.resolve(o.answer ?? 'denied');
    },
    currentPosition: () => {
      calls.push('current');
      if (o.current === 'reject') return Promise.reject(new Error('Location services are off'));
      if (o.current === 'hang') return new Promise(() => undefined);
      return Promise.resolve({ lat: 1, lon: 2 });
    },
    lastKnownPosition: () => {
      calls.push('last');
      if (o.last === 'reject') return Promise.reject(new Error('no'));
      return Promise.resolve(o.last === 'ok' ? { lat: 3, lon: 4 } : null);
    },
    timeout: () => (o.timesOut === true ? Promise.resolve() : new Promise(() => undefined)),
  };
  return { d, calls };
}

describe('locateForNearMe', () => {
  it('already allowed: one current read, no prompt, no fallback', async () => {
    const { d, calls } = deps({ permission: 'granted', current: 'ok' });
    expect(await locateForNearMe(d)).toEqual({ kind: 'found', here: { lat: 1, lon: 2 } });
    expect(calls).toEqual(['get', 'current']);
  });

  it('not asked yet: prompts once, then reads', async () => {
    const { d, calls } = deps({ permission: 'undetermined', answer: 'granted', current: 'ok' });
    expect(await locateForNearMe(d)).toEqual({ kind: 'found', here: { lat: 1, lon: 2 } });
    expect(calls).toEqual(['get', 'request', 'current']);
  });

  it('refused at the prompt: denied, and no position is read', async () => {
    for (const answer of ['denied', 'blocked', 'undetermined'] as const) {
      const { d, calls } = deps({ permission: 'undetermined', answer });
      expect(await locateForNearMe(d)).toEqual({ kind: 'denied' });
      expect(calls).toEqual(['get', 'request']);
    }
  });

  it('the phone will not ask again: denied without a prompt (never nag)', async () => {
    const { d, calls } = deps({ permission: 'blocked' });
    expect(await locateForNearMe(d)).toEqual({ kind: 'denied' });
    expect(calls).toEqual(['get']);
  });

  it('current read fails: falls back to the last known position', async () => {
    const { d, calls } = deps({ permission: 'granted', current: 'reject', last: 'ok' });
    expect(await locateForNearMe(d)).toEqual({ kind: 'found', here: { lat: 3, lon: 4 } });
    expect(calls).toEqual(['get', 'current', 'last']);
  });

  it('current read times out: falls back to the last known position', async () => {
    const { d } = deps({ permission: 'granted', current: 'hang', last: 'ok', timesOut: true });
    expect(await locateForNearMe(d)).toEqual({ kind: 'found', here: { lat: 3, lon: 4 } });
  });

  it('no position at all: unavailable', async () => {
    for (const last of ['null', 'reject'] as const) {
      const { d } = deps({ permission: 'granted', current: 'hang', last, timesOut: true });
      expect(await locateForNearMe(d)).toEqual({ kind: 'unavailable' });
    }
  });
});
