import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { distanceM, type LatLon } from './geo.ts';
import { cutShape, legShapeInput, MAX_STOP_OFF_SHAPE_M } from './shape.ts';
import { parseShapesZip, parseStaticZip } from './static.ts';
import { indexFeed, timetableOn } from './timetable.ts';

// Synthetic geometry in metres east (x) and north (y) of a point in London, so each case reads
// as a street drawing. Real-data cases are at the bottom.
const O = { lat: 43.0, lon: -81.25 };
const M_PER_DEG = (6_371_008.8 * Math.PI) / 180;
const at = (x: number, y: number): LatLon => ({
  lat: O.lat + y / M_PER_DEG,
  lon: O.lon + x / (M_PER_DEG * Math.cos((O.lat * Math.PI) / 180)),
});
/** Back to metres, rounded to 0.1 m, to compare shapes readably. */
const xy = (p: LatLon) => [
  Math.round((p.lon - O.lon) * M_PER_DEG * Math.cos((O.lat * Math.PI) / 180) * 10) / 10,
  Math.round((p.lat - O.lat) * M_PER_DEG * 10) / 10,
];
const length = (line: readonly LatLon[]) =>
  line.reduce((n, p, i) => (i === 0 ? 0 : n + distanceM(line[i - 1] ?? p, p)), 0);

describe('cutShape on a straight street', () => {
  // A street east along y = 0 with a vertex every 100 m; stops 10 m north of it.
  const street = [0, 100, 200, 300, 400, 500].map((x) => at(x, 0));
  const stops = [at(50, 10), at(250, 10), at(450, 10)];

  it('runs from the place nearest the boarding stop to the place nearest the alighting stop', () => {
    expect(cutShape(street, stops, 0, 1)?.map(xy)).toEqual([
      [50, 0],
      [100, 0],
      [200, 0],
      [250, 0],
    ]);
    expect(cutShape(street, stops, 1, 2)?.map(xy)).toEqual([
      [250, 0],
      [300, 0],
      [400, 0],
      [450, 0],
    ]);
  });

  it('does not repeat a vertex when a stop sits exactly on one', () => {
    const onVertex = [at(100, 0), at(300, 0)];
    expect(cutShape(street, onVertex, 0, 1)?.map(xy)).toEqual([
      [100, 0],
      [200, 0],
      [300, 0],
    ]);
  });

  it('cuts within one segment when both stops are on it', () => {
    const close = [at(120, 5), at(180, 5)];
    expect(cutShape(street, close, 0, 1)?.map(xy)).toEqual([
      [120, 0],
      [180, 0],
    ]);
  });
});

describe('cutShape when the shape passes a stop twice', () => {
  // Out along y = 0 to x = 600, back along y = 20 (an out-and-back on a divided road).
  const outAndBack = [
    ...[0, 200, 400, 600].map((x) => at(x, 0)),
    ...[600, 400, 200, 0].map((x) => at(x, 20)),
  ];

  it('puts a return-trip stop on the return pass even when the outbound pass is nearer', () => {
    // C is 8 m from the outbound line and 12 m from the return line: nearest-point alone would
    // put it on the way out and cut backwards.
    const stops = [at(100, -5), at(600, 10), at(300, 8)];
    const cut = cutShape(outAndBack, stops, 1, 2);
    expect(cut?.map(xy)).toEqual([
      [600, 10],
      [600, 20],
      [400, 20],
      [300, 20],
    ]);
  });

  it('starts a ride from a loop terminus on the first pass, not the last', () => {
    // A loop that starts and ends at the same stop S, via X.
    const loop = [at(0, 0), at(300, 0), at(300, 300), at(0, 300), at(0, 0)];
    const s = at(5, 5);
    const x = at(305, 150);
    const toX = cutShape(loop, [s, x, s], 0, 1);
    expect(toX?.map(xy)).toEqual([
      [5, 0],
      [300, 0],
      [300, 150],
    ]);
    const back = cutShape(loop, [s, x, s], 1, 2);
    expect(back?.map(xy)).toEqual([
      [300, 150],
      [300, 300],
      [0, 300],
      [0, 5],
    ]);
  });
});

describe('cutShape falls back (null) instead of drawing a wrong street', () => {
  const street = [0, 100, 200, 300, 400].map((x) => at(x, 0));

  it(`when a stop on the ride is more than ${String(MAX_STOP_OFF_SHAPE_M)} m from the shape`, () => {
    const near = MAX_STOP_OFF_SHAPE_M - 1;
    const far = MAX_STOP_OFF_SHAPE_M + 1;
    expect(cutShape(street, [at(50, near), at(350, 0)], 0, 1)).not.toBeNull();
    expect(cutShape(street, [at(50, far), at(350, 0)], 0, 1)).toBeNull();
    expect(cutShape(street, [at(50, 0), at(350, far)], 0, 1)).toBeNull();
    // An intermediate stop of the ride counts; one outside the ride does not.
    expect(cutShape(street, [at(50, 0), at(200, far), at(350, 0)], 0, 2)).toBeNull();
    expect(cutShape(street, [at(50, far), at(200, 0), at(350, 0)], 1, 2)).not.toBeNull();
  });

  it('when the stops run against the direction the shape is drawn', () => {
    const reversed = [at(250, 5), at(150, 5)];
    expect(cutShape(street, reversed, 0, 1)).toBeNull();
  });

  it('when boarding is not before alighting, or an index is out of range', () => {
    const stops = [at(50, 0), at(150, 0), at(350, 0)];
    expect(cutShape(street, stops, 2, 0)).toBeNull();
    expect(cutShape(street, stops, 1, 1)).toBeNull();
    expect(cutShape(street, stops, -1, 1)).toBeNull();
    expect(cutShape(street, stops, 0, 3)).toBeNull();
  });

  it('when the shape has fewer than two points', () => {
    expect(cutShape([at(0, 0)], [at(0, 0), at(10, 0)], 0, 1)).toBeNull();
    expect(cutShape([], [at(0, 0), at(10, 0)], 0, 1)).toBeNull();
  });
});

describe('cutShape and legShapeInput on the real LTC fixture (no shape_dist_traveled)', () => {
  const zip = new Uint8Array(
    readFileSync(new URL('../../../data/fixtures/ltc/2026-11-30/static.zip', import.meta.url)),
  );
  const feed = parseStaticZip(zip);
  const shapes = new Map(parseShapesZip(zip).map((s) => [s.shapeId, s.points]));
  const date = Temporal.PlainDate.from('2026-11-30');
  const tt = timetableOn(indexFeed(feed), date);

  it('cuts every ride between consecutive stops of every route 02 and 13 pattern', () => {
    const seen = new Set<string>();
    let rides = 0;
    let nulls = 0;
    for (const trip of tt.trips) {
      const shapeId = trip.trip.shapeId;
      const shape = shapeId === null ? undefined : shapes.get(shapeId);
      expect(shape, `trip ${trip.trip.tripId} shape`).toBeDefined();
      if (shape === undefined) continue;
      const key = `${String(shapeId)}|${trip.stopTimes.map((s) => s.stopId).join(',')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const stops = trip.stopTimes.map((s) => tt.index.stops.get(s.stopId) ?? O);
      for (let i = 0; i + 1 < stops.length; i++) {
        rides++;
        const cut = cutShape(shape, stops, i, i + 1);
        if (cut === null) {
          nulls++;
          continue;
        }
        const a = stops[i] ?? O;
        const b = stops[i + 1] ?? O;
        // Starts and ends beside its stops, and follows streets: never shorter than most of
        // the straight line between them (stops sit up to ~90 m off the shape at malls).
        expect(distanceM(cut[0] ?? O, a)).toBeLessThanOrEqual(MAX_STOP_OFF_SHAPE_M);
        expect(distanceM(cut[cut.length - 1] ?? O, b)).toBeLessThanOrEqual(MAX_STOP_OFF_SHAPE_M);
        expect(length(cut)).toBeGreaterThan(distanceM(a, b) - 2 * MAX_STOP_OFF_SHAPE_M);
      }
    }
    expect(rides).toBeGreaterThan(500);
    // Route 13's shape 78192 starts about 450 m from its first stop (measured); those two
    // rides fall back to the stop line. Nothing else may.
    expect(nulls).toBeLessThanOrEqual(2);
  });

  it('gives a ride from first stop to last nearly the whole shape', () => {
    // A route 02 trip of today's service day, boarding at its first stop, riding to its last.
    const trip = tt.trips.find((t) => t.trip.routeId === '02' && t.serviceDate.equals(date));
    expect(trip).toBeDefined();
    if (trip === undefined) return;
    const first = trip.stopTimes[0];
    const last = trip.stopTimes[trip.stopTimes.length - 1];
    if (first === undefined || last === undefined) throw new Error('trip has no stops');
    const input = legShapeInput(tt, {
      tripId: trip.trip.tripId,
      serviceDate: date,
      fromStopId: first.stopId,
      fromSeq: first.stopSequence,
      toSeq: last.stopSequence,
    });
    expect(input).not.toBeNull();
    if (input === null) return;
    expect(input.shapeId).toBe(trip.trip.shapeId);
    expect(input.fromIndex).toBe(0);
    expect(input.toIndex).toBe(trip.stopTimes.length - 1);
    const shape = shapes.get(input.shapeId) ?? [];
    const cut = cutShape(shape, input.stops, input.fromIndex, input.toIndex);
    expect(cut).not.toBeNull();
    // Whole trip: the cut is (nearly) the whole shape.
    expect(cut?.length).toBeGreaterThan(shape.length - 5);
    expect(length(cut ?? [])).toBeGreaterThan(0.95 * length(shape));
  });

  it('legShapeInput is null for a trip not in this timetable', () => {
    const trip = tt.trips[0];
    const st = trip?.stopTimes[0];
    if (trip === undefined || st === undefined) throw new Error('empty timetable');
    const leg = {
      tripId: trip.trip.tripId,
      serviceDate: date.add({ days: 1 }),
      fromStopId: st.stopId,
      fromSeq: st.stopSequence,
      toSeq: st.stopSequence + 1,
    };
    expect(legShapeInput(tt, leg)).toBeNull();
    expect(legShapeInput(tt, { ...leg, serviceDate: date, tripId: 'no-such-trip' })).toBeNull();
  });
});
