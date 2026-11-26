import { readFileSync } from 'node:fs';
import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import { describe, expect, it } from 'vitest';
import { decodeTripUpdates, RealtimeFeedError } from './rt.ts';

const { FeedMessage } = GtfsRealtimeBindings.transit_realtime;

// First snapshot of the 2026-11-25 set: routes 02, 04, 10, 17 at 00:33:30Z.
const REAL = new Uint8Array(
  readFileSync(
    new URL(
      '../../../data/fixtures/ltc/2026-11-25/rt/2026-11-26T00-33-41Z/tripUpdates.pb',
      import.meta.url,
    ),
  ),
);

/** A trip update entity shaped like LTC's (trip 2385833, stop 7), with overrides. */
function message(trip: Record<string, unknown>, stu: Record<string, unknown> = {}, header = {}) {
  return new Uint8Array(
    FeedMessage.encode(
      FeedMessage.fromObject({
        header: {
          gtfsRealtimeVersion: '2.0',
          incrementality: 'FULL_DATASET',
          timestamp: 1795653210,
          ...header,
        },
        entity: [
          {
            id: '2385833',
            tripUpdate: {
              trip: {
                tripId: '2385833',
                startTime: '19:29:00',
                startDate: '20261125',
                routeId: '02',
                ...trip,
              },
              stopTimeUpdate: [
                {
                  stopSequence: 7,
                  stopId: 'CARLCAPR',
                  arrival: { delay: 63, time: 1795653213, scheduledTime: 1795653150 },
                  departure: { delay: 63, time: 1795653213, scheduledTime: 1795653150 },
                  ...stu,
                },
              ],
            },
          },
        ],
      }),
    ).finish(),
  );
}

describe('decodeTripUpdates on a real snapshot', () => {
  const feed = decodeTripUpdates(REAL);

  it('reads the header time and every entity, rejecting none', () => {
    expect(feed.timestamp.toString()).toBe('2026-11-26T00:33:30Z');
    expect(feed.rejected).toBe(0);
    expect(new Set(feed.trips.map((t) => t.routeId))).toEqual(new Set(['02', '04', '10', '17']));
  });

  it('reads LTC’s cancelled trip and its skipped stops', () => {
    const c = feed.trips.find((t) => t.tripId === '2390521');
    expect(c?.relationship).toBe('CANCELED');
    expect(c?.routeId).toBe('17');
    expect(c?.stops.every((s) => s.skipped)).toBe(true);
  });

  it('keeps trips with direction_id 11 (outside the spec) and marks the direction unknown', () => {
    const t = feed.trips.find((x) => x.tripId === '2387960');
    expect(t).toBeDefined();
    expect(t?.directionId).toBeNull();
  });

  it('keeps both copies LTC sends of an added trip (ADDED and DUPLICATED)', () => {
    const copies = feed.trips.filter((t) => t.tripId === '2386456');
    expect(copies.map((t) => t.relationship)).toEqual(['ADDED', 'DUPLICATED']);
  });
});

describe('decodeTripUpdates validation', () => {
  it('decodes a stop event with its scheduled time and the service date', () => {
    const f = decodeTripUpdates(message({ directionId: 1 }));
    const t = f.trips[0];
    expect(t?.startDate.toString()).toBe('2026-11-25');
    expect(t?.directionId).toBe(1);
    expect(t?.relationship).toBe('SCHEDULED');
    expect(t?.stops[0]?.departure?.time.toString()).toBe('2026-11-26T00:33:33Z');
    expect(t?.stops[0]?.departure?.scheduled?.toString()).toBe('2026-11-26T00:32:30Z');
  });

  it('rejects bytes that are not a FeedMessage', () => {
    expect(() => decodeTripUpdates(new Uint8Array([0xff, 0xff, 0xff]))).toThrow(RealtimeFeedError);
  });

  it('rejects a feed whose header time is missing or implausible', () => {
    expect(() => decodeTripUpdates(message({}, {}, { timestamp: 0 }))).toThrow(RealtimeFeedError);
    expect(() => decodeTripUpdates(message({}, {}, { timestamp: 32503698000 }))).toThrow(
      RealtimeFeedError,
    );
  });

  it('drops and counts an entity with an impossible service date, keeping the feed', () => {
    const f = decodeTripUpdates(message({ startDate: '20261340' }));
    expect(f.trips).toEqual([]);
    expect(f.rejected).toBe(1);
  });

  it('drops an entity whose stop time is implausible rather than trusting it', () => {
    const f = decodeTripUpdates(message({}, { departure: { time: 1 } }));
    expect(f.rejected).toBe(1);
  });

  it('drops an entity with no service date (matching needs trip_id + start_date, §4.2)', () => {
    const f = decodeTripUpdates(message({ startDate: undefined }));
    expect(f.rejected).toBe(1);
  });

  it('a stop event without scheduled_time has scheduled null, not a guess', () => {
    const f = decodeTripUpdates(
      message({}, { arrival: { time: 1795653213 }, departure: { time: 1795653213 } }),
    );
    expect(f.trips[0]?.stops[0]?.departure?.scheduled).toBeNull();
  });
});
