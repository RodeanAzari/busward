// Drizzle table definitions. Migrations are generated from this file with drizzle-kit.

import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  pgTable,
  primaryKey,
  serial,
  smallint,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

// ---- GTFS static (CLAUDE.md §4.3). Every row belongs to one loaded feed version; several
// versions are kept because LTC publishes the next schedule weeks before it starts (§4.1).

/** A row exists only once its whole feed has loaded (the load is one transaction). */
export const feedVersions = pgTable('feed_versions', {
  id: serial('id').primaryKey(),
  sha256: text('sha256').notNull().unique(),
  feedVersion: text('feed_version').notNull(),
  startDate: date('start_date').notNull(),
  endDate: date('end_date').notNull(),
  loadedAt: timestamp('loaded_at', { withTimezone: true, mode: 'string' }).notNull(),
});

const version = () =>
  integer('feed_version_id')
    .notNull()
    .references(() => feedVersions.id, { onDelete: 'cascade' });

export const routes = pgTable(
  'routes',
  {
    feedVersionId: version(),
    routeId: text('route_id').notNull(),
    shortName: text('short_name').notNull(),
    longName: text('long_name').notNull(),
    routeType: smallint('route_type').notNull(),
    color: text('color'),
  },
  (t) => [primaryKey({ columns: [t.feedVersionId, t.routeId] })],
);

export const stops = pgTable(
  'stops',
  {
    feedVersionId: version(),
    stopId: text('stop_id').notNull(),
    code: text('code'),
    name: text('name').notNull(),
    lat: doublePrecision('lat').notNull(),
    lon: doublePrecision('lon').notNull(),
    locationType: smallint('location_type').notNull(),
    parentStation: text('parent_station'),
  },
  (t) => [primaryKey({ columns: [t.feedVersionId, t.stopId] })],
);

export const trips = pgTable(
  'trips',
  {
    feedVersionId: version(),
    tripId: text('trip_id').notNull(),
    routeId: text('route_id').notNull(),
    serviceId: text('service_id').notNull(),
    headsign: text('headsign'),
    directionId: smallint('direction_id'),
    blockId: text('block_id'),
    shapeId: text('shape_id'),
  },
  (t) => [
    primaryKey({ columns: [t.feedVersionId, t.tripId] }),
    check('trips_direction_id', sql`${t.directionId} in (0, 1)`),
  ],
);

export const stopTimes = pgTable(
  'stop_times',
  {
    feedVersionId: version(),
    tripId: text('trip_id').notNull(),
    stopSequence: integer('stop_sequence').notNull(),
    stopId: text('stop_id').notNull(),
    /** Seconds after the service-day origin (noon minus 12 h); may exceed 86 400. */
    arrivalSecs: integer('arrival_secs').notNull(),
    departureSecs: integer('departure_secs').notNull(),
    pickupType: smallint('pickup_type').notNull(),
    dropOffType: smallint('drop_off_type').notNull(),
  },
  (t) => [
    // Also serves lookups by (trip_id, stop_sequence), as §4.3 asks.
    primaryKey({ columns: [t.feedVersionId, t.tripId, t.stopSequence] }),
    index('stop_times_stop_departure').on(t.feedVersionId, t.stopId, t.departureSecs),
  ],
);

export const calendar = pgTable(
  'calendar',
  {
    feedVersionId: version(),
    serviceId: text('service_id').notNull(),
    monday: boolean('monday').notNull(),
    tuesday: boolean('tuesday').notNull(),
    wednesday: boolean('wednesday').notNull(),
    thursday: boolean('thursday').notNull(),
    friday: boolean('friday').notNull(),
    saturday: boolean('saturday').notNull(),
    sunday: boolean('sunday').notNull(),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
  },
  (t) => [primaryKey({ columns: [t.feedVersionId, t.serviceId] })],
);

export const calendarDates = pgTable(
  'calendar_dates',
  {
    feedVersionId: version(),
    serviceId: text('service_id').notNull(),
    date: date('date').notNull(),
    /** 1 added, 2 removed. */
    exceptionType: smallint('exception_type').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.feedVersionId, t.serviceId, t.date] }),
    check('calendar_dates_exception_type', sql`${t.exceptionType} in (1, 2)`),
  ],
);
