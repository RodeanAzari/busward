import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import { describe, expect, it } from 'vitest';
import { RealtimeFeedError } from './rt.ts';
import { decodeVehiclePositions } from './rt-vehicles.ts';

const { FeedMessage } = GtfsRealtimeBindings.transit_realtime;

// The real snapshot is read in vehicle.test.ts; these are the validation edges.

/** One vehicle entity shaped like LTC's (2026-11-30 snapshot, bus 347 on 2314261), with overrides. */
function message(vehicle: Record<string, unknown> = {}, header = {}) {
  return new Uint8Array(
    FeedMessage.encode(
      FeedMessage.fromObject({
        header: {
          gtfsRealtimeVersion: '2.0',
          incrementality: 'FULL_DATASET',
          timestamp: 1796082434,
          ...header,
        },
        entity: [
          {
            id: '347',
            vehicle: {
              trip: { tripId: '2314261', startDate: '20261130', routeId: '02' },
              position: { latitude: 43.002159, longitude: -81.17347, bearing: 344 },
              currentStopSequence: 17,
              timestamp: 1796082419,
              stopId: 'ARGYMAL2',
              vehicle: { id: '3347', label: '347' },
              ...vehicle,
            },
          },
        ],
      }),
    ).finish(),
  );
}

describe('decodeVehiclePositions validation', () => {
  it('reads a well-formed vehicle', () => {
    const f = decodeVehiclePositions(message());
    expect(f.rejected).toBe(0);
    expect(f.vehicles[0]).toMatchObject({ tripId: '2314261', bearing: 344 });
    expect(f.vehicles[0]?.startDate.toString()).toBe('2026-11-30');
  });

  it('rejects bytes that are not a FeedMessage, and a bad header', () => {
    expect(() => decodeVehiclePositions(new Uint8Array([0xff, 0xff, 0xff]))).toThrow(
      RealtimeFeedError,
    );
    expect(() => decodeVehiclePositions(message({}, { timestamp: 0 }))).toThrow(RealtimeFeedError);
  });

  it('drops and counts a vehicle with no position, an impossible one or a bad date', () => {
    expect(decodeVehiclePositions(message({ position: null })).rejected).toBe(1);
    expect(
      decodeVehiclePositions(message({ position: { latitude: 91, longitude: 0 } })).rejected,
    ).toBe(1);
    expect(
      decodeVehiclePositions(message({ trip: { tripId: '2314261', startDate: '20261340' } }))
        .rejected,
    ).toBe(1);
    expect(decodeVehiclePositions(message({ timestamp: 1 })).rejected).toBe(1);
  });

  it('skips a bus on no trip (nothing to match it to) without counting it as bad', () => {
    const f = decodeVehiclePositions(message({ trip: null }));
    expect(f.vehicles).toEqual([]);
    expect(f.rejected).toBe(0);
  });

  it('a vehicle without its own time keeps timestamp null, not a guess', () => {
    expect(decodeVehiclePositions(message({ timestamp: null })).vehicles[0]?.timestamp).toBeNull();
  });
});
