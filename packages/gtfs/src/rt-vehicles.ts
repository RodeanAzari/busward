// Decode and validate an LTC GTFS-realtime Vehicle Positions feed (CLAUDE.md §4.1 item 6, §2.4
// F3). Untrusted input (HTTP only): a bad header rejects the feed, a bad entity is dropped and
// counted, never guessed at. Only what the map needs is kept: which trip, where, and when.
//
// LTC's `start_date` here is the calendar date, not the service date, after midnight
// (2026-12-02 05:06Z capture: trips 2314235 and 2314198 of service day 2026-12-01 carried
// 20261202 in Vehicle Positions and 20261201 in Trip Updates). vehicle.ts resolves that.

import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import { z } from 'zod';
import { EpochSeconds, Header, RealtimeFeedError, ServiceDate } from './rt.ts';

const { FeedMessage } = GtfsRealtimeBindings.transit_realtime;

export interface RtVehicle {
  /** LTC's id for the bus (`vehicle.vehicle.id`); the one Trip Updates name; null if absent. */
  vehicleId: string | null;
  tripId: string;
  /** As LTC sends it: the calendar date after midnight (see above). */
  startDate: Temporal.PlainDate;
  lat: number;
  lon: number;
  /** Degrees clockwise from north; null if absent. */
  bearing: number | null;
  /** When the position was measured; null if the entity has no timestamp. */
  timestamp: Temporal.Instant | null;
}

export interface VehiclePositionsFeed {
  timestamp: Temporal.Instant;
  vehicles: RtVehicle[];
  /** Entities dropped because they failed validation. */
  rejected: number;
}

const Entity = z.object({
  id: z.string(),
  vehicle: z
    .object({
      trip: z.object({ tripId: z.string().min(1).max(100), startDate: ServiceDate }).optional(),
      position: z.object({
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
        bearing: z.number().min(0).max(360).optional(),
      }),
      timestamp: EpochSeconds.optional(),
      vehicle: z.object({ id: z.string().max(100).optional() }).optional(),
    })
    .optional(),
});

/** Decode a Vehicle Positions FeedMessage. Throws RealtimeFeedError if the message or header is bad. */
export function decodeVehiclePositions(bytes: Uint8Array): VehiclePositionsFeed {
  let raw: Record<string, unknown>;
  try {
    raw = FeedMessage.toObject(FeedMessage.decode(bytes), {
      longs: Number,
      enums: String,
      defaults: false,
    });
  } catch (err) {
    throw new RealtimeFeedError(`vehicle positions: not a FeedMessage (${String(err)})`);
  }
  const header = Header.safeParse(raw.header);
  if (!header.success) throw new RealtimeFeedError('vehicle positions: missing or invalid header');

  const vehicles: RtVehicle[] = [];
  let rejected = 0;
  const entities = Array.isArray(raw.entity) ? (raw.entity as unknown[]) : [];
  for (const e of entities) {
    const parsed = Entity.safeParse(e);
    if (!parsed.success) {
      rejected++;
      continue;
    }
    const v = parsed.data.vehicle;
    // Not a vehicle entity, or a bus on no trip: nothing to match it to.
    if (v?.trip === undefined) continue;
    vehicles.push({
      vehicleId: v.vehicle?.id !== undefined && v.vehicle.id !== '' ? v.vehicle.id : null,
      tripId: v.trip.tripId,
      startDate: v.trip.startDate,
      lat: v.position.latitude,
      lon: v.position.longitude,
      bearing: v.position.bearing ?? null,
      timestamp: v.timestamp ?? null,
    });
  }
  return { timestamp: header.data.timestamp, vehicles, rejected };
}
