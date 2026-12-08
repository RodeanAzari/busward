import { readFileSync } from 'node:fs';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  FeedValidationError,
  MAX_SHAPES_BYTES,
  MAX_UNCOMPRESSED_BYTES,
  parseGtfsDate,
  parseGtfsTime,
  parseShapesZip,
  parseStaticZip,
} from './static.ts';

const hms = (h: number, m = 0, s = 0) => h * 3600 + m * 60 + s;

describe('parseGtfsTime', () => {
  it("reads LTC's space-padded and past-midnight times", () => {
    expect(parseGtfsTime(' 6:04:00')).toBe(hms(6, 4));
    expect(parseGtfsTime('06:04:00')).toBe(hms(6, 4));
    expect(parseGtfsTime('24:01:25')).toBe(hms(24, 1, 25));
    expect(parseGtfsTime('26:03:00')).toBe(hms(26, 3));
    expect(parseGtfsTime('0:00:00')).toBe(0);
  });

  it('rejects malformed times', () => {
    for (const bad of ['', '6:4:00', '12:60:00', '12:00:60', '12:00', 'noon', '-1:00:00']) {
      expect(() => parseGtfsTime(bad), bad).toThrow(/bad GTFS time/);
    }
  });
});

describe('parseGtfsDate', () => {
  it('reads YYYYMMDD', () => {
    expect(parseGtfsDate('20261129').toString()).toBe('2026-11-29');
  });

  it('rejects impossible or malformed dates', () => {
    for (const bad of ['20260230', '20261301', '2026-11-29', '261129', '']) {
      expect(() => parseGtfsDate(bad), bad).toThrow();
    }
  });
});

describe('parseStaticZip on the real LTC fixture', () => {
  const feed = parseStaticZip(
    new Uint8Array(
      readFileSync(new URL('../../../data/fixtures/ltc/2026-11-24/static.zip', import.meta.url)),
    ),
  );

  it('reads feed_info', () => {
    expect(feed.info.version).toBe('2026 November_20261111');
    expect(feed.info.start.toString()).toBe('2026-11-29');
    expect(feed.info.end.toString()).toBe('2027-02-06');
  });

  it('reads every row of the trimmed routes', () => {
    expect(feed.routes.map((r) => r.routeId)).toEqual(['02', '13']);
    expect(feed.trips).toHaveLength(1565);
    expect(feed.stopTimes).toHaveLength(82413);
    expect(feed.stops).toHaveLength(287);
  });

  it('turns a padded time into seconds and keeps arrival and departure apart', () => {
    const st = feed.stopTimes.find((s) => s.tripId === '2314124' && s.stopSequence === 1);
    expect(st).toMatchObject({
      stopId: 'MARCTRAF',
      arrivalSecs: hms(5, 56),
      departureSecs: hms(5, 56, 8),
    });
  });

  it('keeps past-midnight times above 24 h', () => {
    const st = feed.stopTimes.find((s) => s.tripId === '2314162' && s.stopSequence === 4);
    expect(st?.departureSecs).toBe(hms(24, 1));
  });

  it('reads pickup and drop-off rules (no drop-off at a first stop)', () => {
    const st = feed.stopTimes.find((s) => s.tripId === '2314128' && s.stopSequence === 1);
    expect(st).toMatchObject({ stopId: 'NATSCI', pickupType: 0, dropOffType: 1 });
  });

  it('reads trip direction and stop coordinates', () => {
    expect(feed.trips.find((t) => t.tripId === '2314125')).toMatchObject({
      routeId: '02',
      serviceId: '2',
      directionId: 0,
      headsign: '2B Bonaventure via Dundas',
    });
    expect(feed.stops.find((s) => s.stopId === 'ADELOSG1')).toMatchObject({
      code: '60',
      lat: 42.93825,
      lon: -81.209242,
      parentStation: null,
    });
  });
});

// A minimal valid feed in LTC's real column layout; each test breaks one thing.
const VALID: Record<string, string> = {
  'agency.txt':
    'agency_id,agency_name,agency_url,agency_timezone\nLTC,London Transit,http://www.londontransit.ca,America/Toronto\n',
  'feed_info.txt':
    'feed_publisher_name,feed_publisher_url,feed_lang,feed_start_date,feed_end_date,feed_version\n' +
    'London Transit,http://www.londontransit.ca,en,20261129,20270206,2026 November_20261111\n',
  'calendar.txt':
    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n2,1,1,1,1,1,0,0,20261129,20270206\n',
  'calendar_dates.txt': 'service_id,date,exception_type\n2,20261225,2\n',
  'routes.txt':
    'route_id,agency_id,route_short_name,route_long_name,route_desc,route_type\n02,LTC,02,Route 2,,3\n',
  'trips.txt':
    'route_id,service_id,trip_id,trip_headsign,direction_id,shape_id\n02,2,2314123,2A Natural Science,0,78068\n',
  'stops.txt':
    'stop_id,stop_code,stop_name,stop_lat,stop_lon,location_type,parent_station\n' +
    'KINGRICH,1,King at Richmond,42.983,-81.249,,\nKINGWEL2,2,King at Wellington,42.982,-81.246,,\n',
  'stop_times.txt':
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type\n' +
    '2314123, 6:07:00, 6:07:00,KINGRICH,1,0,1\n2314123, 6:08:31, 6:08:31,KINGWEL2,2,0,0\n',
};

function zip(files: Record<string, string>): Uint8Array {
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
}
const without = (name: string) =>
  Object.fromEntries(Object.entries(VALID).filter(([k]) => k !== name));
const withFile = (name: string, text: string) => ({ ...VALID, [name]: text });

function problems(files: Record<string, string>): string[] {
  try {
    parseStaticZip(zip(files));
  } catch (e) {
    if (e instanceof FeedValidationError) return [...e.problems];
    throw e;
  }
  return [];
}

describe('parseStaticZip validation', () => {
  it('accepts the minimal valid feed', () => {
    expect(problems(VALID)).toEqual([]);
  });

  it('rejects bytes that are not a zip', () => {
    expect(problems({}).length).toBeGreaterThan(0);
    expect(() => parseStaticZip(strToU8('<html>maintenance</html>'))).toThrow(/not a readable zip/);
  });

  it('rejects a feed in another time zone (all our math assumes Toronto)', () => {
    expect(
      problems(withFile('agency.txt', 'agency_name,agency_timezone\nX,America/Vancouver\n')),
    ).toEqual(['agency.txt: timezone America/Vancouver, expected America/Toronto']);
  });

  it('rejects a feed without feed_info (version selection needs its dates)', () => {
    expect(problems(without('feed_info.txt'))).toContain('feed_info.txt: missing');
  });

  it('rejects missing required files and columns', () => {
    expect(problems(without('stop_times.txt'))).toContain('stop_times.txt: missing');
    expect(problems(withFile('trips.txt', 'route_id,trip_id\n02,2314123\n'))).toContain(
      'trips.txt: missing column service_id',
    );
  });

  it('accepts a feed with only calendar_dates, but not one with neither calendar file', () => {
    expect(problems(without('calendar.txt'))).toEqual([]);
    const neither = Object.fromEntries(
      Object.entries(VALID).filter(([k]) => !k.startsWith('calendar')),
    );
    expect(problems(neither)).toContain('calendar.txt and calendar_dates.txt: both missing');
  });

  it('rejects bad values with file and line', () => {
    const bad = VALID['stop_times.txt']?.replace(' 6:08:31, 6:08:31', ' 6:08:31,6:8:31');
    // The bad row is dropped, so its trip is also reported as too short; both are right.
    expect(problems(withFile('stop_times.txt', bad ?? ''))).toContain(
      'stop_times.txt line 3: departure_time: bad GTFS time "6:8:31"',
    );
    const badLat = VALID['stops.txt']?.replace('42.983', '142.983');
    expect(problems(withFile('stops.txt', badLat ?? ''))[0]).toMatch(/stops.txt line 2: stop_lat/);
  });

  it('rejects references to things that do not exist', () => {
    expect(
      problems(withFile('trips.txt', 'route_id,service_id,trip_id\n99,2,2314123\n')),
    ).toContain('trips.txt: trip 2314123 has unknown route_id 99');
    expect(
      problems(withFile('trips.txt', 'route_id,service_id,trip_id\n02,77,2314123\n')),
    ).toContain('trips.txt: trip 2314123 has unknown service_id 77');
    const ghostStop = VALID['stop_times.txt']?.replace('KINGWEL2', 'NOWHERE');
    expect(problems(withFile('stop_times.txt', ghostStop ?? ''))).toContain(
      'stop_times.txt: trip 2314123 has unknown stop_id NOWHERE',
    );
  });

  it('rejects a trip that goes back in time or repeats a stop_sequence', () => {
    const backwards = VALID['stop_times.txt']?.replace(' 6:08:31, 6:08:31', ' 6:06:00, 6:06:00');
    expect(problems(withFile('stop_times.txt', backwards ?? ''))).toContain(
      'stop_times.txt: trip 2314123 goes back in time at seq 2',
    );
    const repeated = VALID['stop_times.txt']?.replace('KINGWEL2,2', 'KINGWEL2,1');
    expect(problems(withFile('stop_times.txt', repeated ?? ''))).toContain(
      'stop_times.txt: trip 2314123 repeats stop_sequence 1',
    );
  });

  it('orders stop times by stop_sequence, not file order, before checking', () => {
    const lines = (VALID['stop_times.txt'] ?? '').trimEnd().split('\n');
    const shuffled = [lines[0], lines[2], lines[1]].join('\n') + '\n';
    expect(problems(withFile('stop_times.txt', shuffled))).toEqual([]);
  });

  it('rejects a departure before the arrival at the same stop', () => {
    const early = VALID['stop_times.txt']?.replace(' 6:07:00, 6:07:00', ' 6:07:00, 6:06:59');
    expect(problems(withFile('stop_times.txt', early ?? ''))).toContain(
      'stop_times.txt: trip 2314123 seq 1 departs before it arrives',
    );
  });

  it('rejects a trip with fewer than two stops, and duplicate IDs', () => {
    const one = (VALID['stop_times.txt'] ?? '').trimEnd().split('\n').slice(0, 2).join('\n') + '\n';
    expect(problems(withFile('stop_times.txt', one))).toContain(
      'stop_times.txt: trip 2314123 has fewer than two stops',
    );
    const dupRoute = (VALID['routes.txt'] ?? '') + '02,LTC,02,Route 2 again,,3\n';
    expect(problems(withFile('routes.txt', dupRoute))).toContain(
      'routes.txt: duplicate route_id 02',
    );
  });

  it('rejects an unknown parent station and a bad direction_id', () => {
    const orphan = VALID['stops.txt']?.replace('42.983,-81.249,,', '42.983,-81.249,,GHOST');
    expect(problems(withFile('stops.txt', orphan ?? ''))).toContain(
      'stops.txt: stop KINGRICH has unknown parent_station GHOST',
    );
    const dir = VALID['trips.txt']?.replace('Natural Science,0', 'Natural Science,2');
    expect(problems(withFile('trips.txt', dir ?? ''))).toContain(
      'trips.txt: trip 2314123 has direction_id "2"',
    );
  });

  it('lists every problem, and the message caps how many it shows', () => {
    const many =
      'stop_id,stop_name,stop_lat,stop_lon\n' +
      Array.from({ length: 30 }, (_, i) => `S${String(i)},x,999,0\n`).join('');
    const p = problems(withFile('stops.txt', many));
    expect(p.length).toBeGreaterThanOrEqual(30);
    const err = (() => {
      try {
        parseStaticZip(zip(withFile('stops.txt', many)));
      } catch (e) {
        return e as Error;
      }
      return null;
    })();
    expect(err?.message).toMatch(/…and \d+ more/);
  });
});

/** A copy of `zipBytes` whose central directory claims `size` uncompressed bytes for `name`. */
function claimSize(zipBytes: Uint8Array, name: string, size: number): Uint8Array {
  const out = zipBytes.slice();
  const dv = new DataView(out.buffer);
  for (let i = 0; i + 46 <= out.length; i++) {
    if (dv.getUint32(i, true) !== 0x02014b50) continue;
    const len = dv.getUint16(i + 28, true);
    if (new TextDecoder().decode(out.subarray(i + 46, i + 46 + len)) === name) {
      dv.setUint32(i + 24, size, true);
      return out;
    }
  }
  throw new Error(`${name} not in zip`);
}

describe('parseStaticZip uncompressed size cap (security review F3)', () => {
  const real = new Uint8Array(
    readFileSync(new URL('../../../data/fixtures/ltc/2026-11-24/static.zip', import.meta.url)),
  );
  // shapes.txt is not part of the feed parseStaticZip reads (parseShapesZip has its own cap).
  const total = Object.entries(unzipSync(real))
    .filter(([name]) => name !== 'shapes.txt')
    .reduce((n, [, f]) => n + f.byteLength, 0);

  it('accepts a real zip that unpacks to exactly the cap and refuses it one byte under', () => {
    expect(parseStaticZip(real, { maxUncompressedBytes: total }).stops.length).toBeGreaterThan(0);
    expect(() => parseStaticZip(real, { maxUncompressedBytes: total - 1 })).toThrow(
      FeedValidationError,
    );
    expect(() => parseStaticZip(real, { maxUncompressedBytes: total - 1 })).toThrow(
      `zip unpacks to more than ${String(total - 1)} bytes`,
    );
  });

  it('the default cap leaves room for the full LTC zip (31 MB unpacked) several times over', () => {
    expect(MAX_UNCOMPRESSED_BYTES).toBeGreaterThanOrEqual(4 * 31_000_000);
  });

  it('refuses a small zip whose header claims more than the default cap, before inflating', () => {
    const bomb = claimSize(zip(VALID), 'stop_times.txt', MAX_UNCOMPRESSED_BYTES + 1);
    expect(bomb.byteLength).toBeLessThan(2_000);
    expect(() => parseStaticZip(bomb)).toThrow(/unpacks to more than/);
  });

  it('fflate never writes past the size a header claims (what makes the cap sufficient)', () => {
    const z = claimSize(zipSync({ 'a.txt': strToU8('x'.repeat(100_000)) }), 'a.txt', 10);
    expect(unzipSync(z)['a.txt']?.byteLength).toBe(10);
  });
});

describe('parseShapesZip', () => {
  const real = new Uint8Array(
    readFileSync(new URL('../../../data/fixtures/ltc/2026-11-30/static.zip', import.meta.url)),
  );

  it('reads every shape of the real fixture in shape_pt_sequence order', () => {
    const shapes = parseShapesZip(real);
    expect(shapes).toHaveLength(27);
    expect(shapes.reduce((n, s) => n + s.points.length, 0)).toBe(7335);
    const s = shapes.find((x) => x.shapeId === '78068');
    expect(s?.points).toHaveLength(53);
    expect(s?.points[0]).toEqual({ lat: 43.003109, lon: -81.173769 });
    expect(s?.points[1]).toEqual({ lat: 43.00234, lon: -81.173369 });
    expect(s?.points[52]).toEqual({ lat: 43.00881, lon: -81.158339 });
    // Every trip's shape_id names a shape in the file.
    const ids = new Set(shapes.map((x) => x.shapeId));
    for (const t of parseStaticZip(real).trips) expect(ids.has(t.shapeId ?? '')).toBe(true);
  });

  const header = 'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n';
  const shapesOf = (text: string) => parseShapesZip(zip(withFile('shapes.txt', text)));
  const shapeProblems = (text: string): string[] => {
    try {
      shapesOf(text);
    } catch (e) {
      if (e instanceof FeedValidationError) return [...e.problems];
      throw e;
    }
    return [];
  };

  it('orders points by shape_pt_sequence, not file order, and keeps shapes apart', () => {
    const shapes = shapesOf(
      header + 'A,43.2,-81.2,20\nB,43.0,-81.0,1\nA,43.1,-81.1,10\nB,43.05,-81.05,2\n',
    );
    expect(shapes).toEqual([
      {
        shapeId: 'A',
        points: [
          { lat: 43.1, lon: -81.1 },
          { lat: 43.2, lon: -81.2 },
        ],
      },
      {
        shapeId: 'B',
        points: [
          { lat: 43.0, lon: -81.0 },
          { lat: 43.05, lon: -81.05 },
        ],
      },
    ]);
  });

  it('accepts and ignores shape_dist_traveled (LTC does not publish it)', () => {
    const withDist =
      'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence,shape_dist_traveled\n' +
      'A,43.0,-81.0,1,0\nA,43.1,-81.1,2,\n';
    expect(shapesOf(withDist)[0]?.points).toHaveLength(2);
  });

  it('is empty when the zip has no shapes.txt (the file is optional in GTFS)', () => {
    expect(parseShapesZip(zip(VALID))).toEqual([]);
  });

  it('rejects bad coordinates, a repeated sequence, a one-point shape and missing columns', () => {
    expect(shapeProblems(header + 'A,93.0,-81.0,1\nA,43.1,-81.1,2\nA,43.2,-81.2,3\n')).toEqual([
      'shapes.txt line 2: shape_pt_lat: expected a number -90–90',
    ]);
    expect(shapeProblems(header + 'A,43.0,-81.0,1\nA,43.1,-81.1,1\n')).toEqual([
      'shapes.txt: shape A repeats shape_pt_sequence 1',
    ]);
    expect(shapeProblems(header + 'A,43.0,-81.0,1\n')).toEqual([
      'shapes.txt: shape A has fewer than two points',
    ]);
    expect(shapeProblems('shape_id,shape_pt_lat,shape_pt_lon\nA,43.0,-81.0\n')).toContain(
      'shapes.txt: missing column shape_pt_sequence',
    );
  });

  it('applies its own size cap to shapes.txt, which never rejects the rest of the feed', () => {
    const bomb = claimSize(zip(withFile('shapes.txt', header)), 'shapes.txt', MAX_SHAPES_BYTES + 1);
    expect(() => parseShapesZip(bomb)).toThrow(/unpacks to more than/);
    expect(parseStaticZip(bomb).trips).toHaveLength(1);
    // Larger than the whole feed's cap too: still not parseStaticZip's concern.
    const huge = claimSize(
      zip(withFile('shapes.txt', header)),
      'shapes.txt',
      MAX_UNCOMPRESSED_BYTES + 1,
    );
    expect(parseStaticZip(huge).trips).toHaveLength(1);
  });

  it('a malformed shapes.txt never stops parseStaticZip', () => {
    expect(parseStaticZip(zip(withFile('shapes.txt', 'garbage\n1,2\n'))).trips).toHaveLength(1);
  });
});
