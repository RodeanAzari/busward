// Decode and validate an LTC GTFS-realtime Trip Updates feed (CLAUDE.md §4.1, §5.5).
// The real-time hosts are HTTP only, so every message is untrusted: the header must be sane or
// the whole feed is rejected; a bad entity is dropped and counted, never guessed at.

import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import { z } from 'zod';

const { FeedMessage } = GtfsRealtimeBindings.transit_realtime;

export type TripRelationship =
  | 'SCHEDULED'
  | 'ADDED'
  | 'UNSCHEDULED'
  | 'CANCELED'
  | 'REPLACEMENT'
  | 'DUPLICATED'
  | 'DELETED'
  | 'NEW';

export interface RtStopEvent {
  /** Predicted (or actual) time. */
  time: Temporal.Instant;
  /** The timetabled time LTC sends alongside (experimental `scheduled_time`); null if absent. */
  scheduled: Temporal.Instant | null;
}

export interface RtStopUpdate {
  stopSequence: number;
  stopId: string;
  skipped: boolean;
  arrival: RtStopEvent | null;
  departure: RtStopEvent | null;
}

export interface RtTripUpdate {
  tripId: string;
  routeId: string;
  directionId: 0 | 1 | null;
  /** The service day the trip belongs to (may be yesterday's date after midnight). */
  startDate: Temporal.PlainDate;
  relationship: TripRelationship;
  /**
   * LTC has named the bus for this trip (`trip_update.vehicle`). Without one, LTC's times are
   * the timetable copied out, not a prediction (live.ts).
   */
  hasVehicle: boolean;
  /**
   * LTC's id for that bus (`trip_update.vehicle.id`), when sent. It is the same id as in Vehicle
   * Positions, so a bus still finishing its previous trip can be found (vehicle.ts).
   */
  vehicleId?: string;
  stops: RtStopUpdate[];
}

export interface TripUpdatesFeed {
  timestamp: Temporal.Instant;
  trips: RtTripUpdate[];
  /** Entities dropped because they failed validation. */
  rejected: number;
}

export class RealtimeFeedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RealtimeFeedError';
  }
}

// Plausible epoch seconds for any time in a live feed: 2020-01-01 to 2100-01-01.
export const EpochSeconds = z
  .number()
  .int()
  .min(1_577_836_800)
  .max(4_102_444_800)
  .transform((s) => Temporal.Instant.fromEpochMilliseconds(s * 1000));

export const Header = z.object({
  gtfsRealtimeVersion: z.string(),
  incrementality: z.literal('FULL_DATASET').optional(),
  timestamp: EpochSeconds,
});

const StopEvent = z
  .object({ time: EpochSeconds, scheduledTime: EpochSeconds.optional() })
  .transform((e): RtStopEvent => ({ time: e.time, scheduled: e.scheduledTime ?? null }));

const StopTimeUpdate = z
  .object({
    stopSequence: z.number().int().min(0),
    stopId: z.string().min(1).max(100),
    scheduleRelationship: z.enum(['SCHEDULED', 'SKIPPED', 'NO_DATA', 'UNSCHEDULED']).optional(),
    arrival: StopEvent.optional(),
    departure: StopEvent.optional(),
  })
  .transform((u): RtStopUpdate => ({
    stopSequence: u.stopSequence,
    stopId: u.stopId,
    skipped: u.scheduleRelationship === 'SKIPPED',
    arrival: u.arrival ?? null,
    departure: u.departure ?? null,
  }));

export const ServiceDate = z
  .string()
  .regex(/^\d{8}$/)
  .transform((s, ctx) => {
    try {
      return Temporal.PlainDate.from(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}`, {
        overflow: 'reject',
      });
    } catch {
      ctx.addIssue({ code: 'custom', message: `invalid date ${s}` });
      return z.NEVER;
    }
  });

const Entity = z.object({
  id: z.string(),
  tripUpdate: z
    .object({
      trip: z.object({
        tripId: z.string().min(1).max(100),
        routeId: z.string().min(1).max(100),
        // LTC sends values outside the spec's 0/1 (11 seen 2026-11-25). Direction is read from
        // the static feed where it matters, so anything else is kept as unknown, not rejected.
        directionId: z
          .number()
          .int()
          .optional()
          .transform((d) => (d === 0 || d === 1 ? d : null)),
        startDate: ServiceDate,
        scheduleRelationship: z
          .enum([
            'SCHEDULED',
            'ADDED',
            'UNSCHEDULED',
            'CANCELED',
            'REPLACEMENT',
            'DUPLICATED',
            'DELETED',
            'NEW',
          ])
          .optional(),
      }),
      vehicle: z.object({ id: z.string().max(100).optional() }).optional(),
      stopTimeUpdate: z.array(StopTimeUpdate).default([]),
    })
    .optional(),
});

/** Decode a Trip Updates FeedMessage. Throws RealtimeFeedError if the message or header is bad. */
export function decodeTripUpdates(bytes: Uint8Array): TripUpdatesFeed {
  let raw: Record<string, unknown>;
  try {
    raw = FeedMessage.toObject(FeedMessage.decode(bytes), {
      longs: Number,
      enums: String,
      defaults: false,
    });
  } catch (err) {
    throw new RealtimeFeedError(`trip updates: not a FeedMessage (${String(err)})`);
  }
  const header = Header.safeParse(raw.header);
  if (!header.success) throw new RealtimeFeedError('trip updates: missing or invalid header');

  const trips: RtTripUpdate[] = [];
  let rejected = 0;
  const entities = Array.isArray(raw.entity) ? (raw.entity as unknown[]) : [];
  for (const e of entities) {
    const parsed = Entity.safeParse(e);
    if (!parsed.success) {
      rejected++;
      continue;
    }
    const tu = parsed.data.tripUpdate;
    if (tu === undefined) continue; // not a trip update entity
    trips.push({
      tripId: tu.trip.tripId,
      routeId: tu.trip.routeId,
      directionId: tu.trip.directionId,
      startDate: tu.trip.startDate,
      relationship: tu.trip.scheduleRelationship ?? 'SCHEDULED',
      hasVehicle: tu.vehicle !== undefined,
      ...(tu.vehicle?.id !== undefined && tu.vehicle.id !== '' ? { vehicleId: tu.vehicle.id } : {}),
      stops: tu.stopTimeUpdate,
    });
  }
  return { timestamp: header.data.timestamp, trips, rejected };
}
