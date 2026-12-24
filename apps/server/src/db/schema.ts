// Drizzle table definitions. Migrations are generated from this file with drizzle-kit.

import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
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

/**
 * shapes.txt, one row per shape with its points as two arrays in shape_pt_sequence order (the
 * Map tab draws the planned bus's street path; DECISIONS 2026-12-08). One row per point would
 * be about five times larger (4.6 MB against 0.97 MB for the 2026-11-11 feed) for a table only
 * ever read one whole shape at a time.
 */
export const shapes = pgTable(
  'shapes',
  {
    feedVersionId: version(),
    shapeId: text('shape_id').notNull(),
    lats: doublePrecision('lats').array().notNull(),
    lons: doublePrecision('lons').array().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.feedVersionId, t.shapeId] }),
    check(
      'shapes_points',
      sql`cardinality(${t.lats}) = cardinality(${t.lons}) and cardinality(${t.lats}) >= 2`,
    ),
  ],
);

// ---- Feed logger (CLAUDE.md §4.4). No user data. One row per trip per stop: the last
// prediction seen before the bus passed the stop. Stats key on route, direction, stop and
// scheduled time, never trip_id (renumbered every feed version); trip_id and stop_sequence
// are the primary key so a restart or a second poller cannot log a stop twice.

export const rtObservations = pgTable(
  'rt_observations',
  {
    serviceDate: date('service_date').notNull(),
    tripId: text('trip_id').notNull(),
    stopSequence: integer('stop_sequence').notNull(),
    routeId: text('route_id').notNull(),
    /** From the real-time feed when it is 0 or 1; null when absent or out of range. */
    directionId: smallint('direction_id'),
    stopId: text('stop_id').notNull(),
    /**
     * Timetabled departure from the static version in force (never LTC's scheduled_time), in
     * seconds after the service-day origin; null when that timetable has no such trip and stop.
     */
    scheduledDepartureSecs: integer('scheduled_departure_secs'),
    /**
     * Last predicted departure before the stop dropped out, never before the timetabled
     * departure (live.ts expectedDeparture); null for skipped or cancelled.
     */
    observedDepartureTs: timestamp('observed_departure_ts', { withTimezone: true, mode: 'string' }),
    delaySecs: integer('delay_secs'),
    wasCanceled: boolean('was_canceled').notNull(),
    wasSkipped: boolean('was_skipped').notNull(),
    /** Static version in force on the service date when logged, if any was loaded. */
    feedVersionId: integer('feed_version_id').references(() => feedVersions.id, {
      onDelete: 'set null',
    }),
  },
  (t) => [
    primaryKey({ columns: [t.serviceDate, t.tripId, t.stopSequence] }),
    check(
      'rt_observations_direction_id',
      sql`${t.directionId} is null or ${t.directionId} in (0, 1)`,
    ),
  ],
);

/**
 * How late buses have run, by route, direction, stop and hour (P2-1; DECISIONS 2026-12-24
 * "Reliability figures"). No user data. Rebuilt whole every night from `rt_observations`
 * (jobs/reliability.ts), which leaves out weekends, holidays and groups with too few trips, so a
 * row here is always enough to show.
 */
export const stopReliability = pgTable(
  'stop_reliability',
  {
    routeId: text('route_id').notNull(),
    /** From the static trip: LTC's live feed never sends it. */
    directionId: smallint('direction_id').notNull(),
    stopId: text('stop_id').notNull(),
    /** Service-day hour of the timetabled departure: 24 or more after midnight. */
    hour: smallint('hour').notNull(),
    /** Share of trips over 5 min late, smoothed towards the overall share. */
    lateShare: doublePrecision('late_share').notNull(),
    /** Weekdays with at least one of the trips counted. */
    weekdays: smallint('weekdays').notNull(),
    /** At least a fifth of the trips ran this many seconds late or more. */
    p80LateSecs: integer('p80_late_secs').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.routeId, t.directionId, t.stopId, t.hour] }),
    check('stop_reliability_late_share', sql`${t.lateShare} between 0 and 1`),
  ],
);

// ---- User side (CLAUDE.md §7.3, §9). Every user-owned table has device_id referencing
// devices with ON DELETE CASCADE, so deleting a device removes everything it owns (§8).

/** An anonymous install. The bearer secret is never stored, only its SHA-256 (§10.3). */
export const devices = pgTable(
  'devices',
  {
    id: uuid('id').primaryKey(),
    /** Hex SHA-256 of the whole bearer secret. */
    secretHash: text('secret_hash').notNull(),
    platform: text('platform').notNull(),
    pushToken: text('push_token'),
    appVersion: text('app_version').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (t) => [check('devices_platform', sql`${t.platform} in ('ios', 'android')`)],
);

const owner = () =>
  uuid('device_id')
    .notNull()
    .references(() => devices.id, { onDelete: 'cascade' });

/** One row per device, created with it. Minutes and seconds-of-day are local (Toronto). */
export const settings = pgTable(
  'settings',
  {
    deviceId: owner().primaryKey(),
    arriveBufferMin: smallint('arrive_buffer_min').notNull().default(10),
    headsUpMin: smallint('heads_up_min').notNull().default(10),
    homeGapMin: smallint('home_gap_min').notNull().default(180),
    /** Quiet hours as seconds after local midnight; both null when off. May wrap midnight. */
    quietStartSecs: integer('quiet_start_secs'),
    quietEndSecs: integer('quiet_end_secs'),
    /** §5.4: course names appear on the lock screen only when this is on. */
    showClassNames: boolean('show_class_names').notNull().default(false),
    /** §2.4 "pause until <date>": no alerts before this date; alerts resume on it. */
    pausedUntil: date('paused_until'),
  },
  (t) => [
    check('settings_quiet_hours', sql`(${t.quietStartSecs} is null) = (${t.quietEndSecs} is null)`),
  ],
);

/** Home stops (§5.1): up to three per device, kept in the order the user gave. */
export const places = pgTable(
  'places',
  {
    deviceId: owner(),
    position: smallint('position').notNull(),
    stopId: text('stop_id').notNull(),
    walkMinutes: smallint('walk_minutes').notNull(),
    label: text('label'),
  },
  (t) => [
    primaryKey({ columns: [t.deviceId, t.position] }),
    unique('places_device_stop').on(t.deviceId, t.stopId),
  ],
);

export const scheduleItems = pgTable(
  'schedule_items',
  {
    id: uuid('id').primaryKey(),
    deviceId: owner(),
    label: text('label').notNull(),
    buildingCode: text('building_code').notNull(),
    room: text('room'),
    /** ISO weekdays, 1 = Monday. */
    weekdays: smallint('weekdays').array().notNull(),
    /** Seconds after local midnight. */
    startSecs: integer('start_secs').notNull(),
    endSecs: integer('end_secs').notNull(),
    firstDate: date('first_date').notNull(),
    lastDate: date('last_date').notNull(),
    intervalWeeks: smallint('interval_weeks').notNull().default(1),
    exdates: date('exdates').array().notNull(),
    kind: text('kind').notNull(),
  },
  (t) => [
    index('schedule_items_device').on(t.deviceId),
    check('schedule_items_kind', sql`${t.kind} in ('class', 'exam', 'custom')`),
  ],
);

/**
 * "Skip today" and "skip this class this week" (§2.4 item 8). item_id null skips the whole
 * date. The unique key treats null as a value, so one whole-day skip per date.
 */
export const skips = pgTable(
  'skips',
  {
    deviceId: owner(),
    date: date('date').notNull(),
    itemId: uuid('item_id').references(() => scheduleItems.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (t) => [unique('skips_device_date_item').on(t.deviceId, t.date, t.itemId).nullsNotDistinct()],
);

/**
 * "Was this alert right?" (§2.4 item 12). plan_id has no foreign key until commute_plans
 * exists (M4). device_id becomes null when the retention job unlinks it after 30 days (§9).
 */
export const feedback = pgTable(
  'feedback',
  {
    id: uuid('id').primaryKey(),
    deviceId: uuid('device_id').references(() => devices.id, { onDelete: 'cascade' }),
    /** Null once the plan is purged (plans live 30 days, feedback 12 months, §9). */
    planId: uuid('plan_id').references(() => commutePlans.id, { onDelete: 'set null' }),
    verdict: text('verdict').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (t) => [
    unique('feedback_device_plan').on(t.deviceId, t.planId),
    check(
      'feedback_verdict',
      sql`${t.verdict} in ('right', 'bus_late', 'bus_full', 'bus_never_came')`,
    ),
  ],
);

// ---- Static feed archive (CLAUDE.md §4.1). Every zip ever downloaded, by hash: LTC replaces
// the file at its single URL and an old schedule cannot be downloaded again. ~5 MB each.

const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => 'bytea',
});

export const staticFeedArchive = pgTable('static_feed_archive', {
  sha256: text('sha256').primaryKey(),
  zip: bytea('zip').notNull(),
  fetchedAt: timestamp('fetched_at', { withTimezone: true, mode: 'string' }).notNull(),
  lastModified: text('last_modified'),
});

// ---- Commute plans (CLAUDE.md §5.2, §5.3, §7.3). One row per (device, service date, kind,
// schedule item); re-planning updates the row so its id (referenced by feedback) is stable.

export const PLAN_STATES = [
  'PLANNED',
  'MONITORING',
  'HEADS_UP_SENT',
  'LEAVE_SENT',
  'DONE',
  'REPLANNED',
  'SKIPPED',
  'NO_ROUTE',
  'EXPIRED',
] as const;

export const commutePlans = pgTable(
  'commute_plans',
  {
    id: uuid('id').primaryKey(),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    serviceDate: date('service_date').notNull(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => scheduleItems.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    state: text('state').notNull(),
    /** Outbound: class start − arrive buffer. Return: when the last class ends. */
    targetAt: timestamp('target_at', { withTimezone: true, mode: 'string' }).notNull(),
    /** When to leave home (outbound primary) or campus (first bus home); null for NO_ROUTE. */
    leaveAt: timestamp('leave_at', { withTimezone: true, mode: 'string' }),
    /** The planner's full result for this commute (legs, backup, safe, walk hint). */
    plan: jsonb('plan').notNull(),
    feedVersionId: integer('feed_version_id')
      .notNull()
      .references(() => feedVersions.id, { onDelete: 'cascade' }),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull(),
    /** The live monitor's state for this commute (M5); null until monitoring starts. */
    monitor: jsonb('monitor'),
  },
  (t) => [
    unique('commute_plans_slot').on(t.deviceId, t.serviceDate, t.kind, t.itemId),
    index('commute_plans_leave').on(t.leaveAt),
    check('commute_plans_kind', sql`${t.kind} in ('outbound', 'return')`),
    check(
      'commute_plans_state',
      sql.raw(`state in (${PLAN_STATES.map((s) => `'${s}'`).join(', ')})`),
    ),
  ],
);

// ---- Notification log (CLAUDE.md §5.4). One row per push the engine decided to send, keyed
// (plan_id, kind, sequence): the row is inserted before sending and a duplicate insert means
// "do not send", so a retry, a second worker or a restart cannot send the same alert twice.
// device_id makes the per-user daily cap one indexed count and lets a device delete cascade.

export const NOTIFICATION_KINDS = [
  'heads_up',
  'leave_now',
  'update',
  'no_route',
  'return',
] as const;
export const NOTIFICATION_STATUSES = [
  'pending',
  'sent',
  'suppressed',
  'failed',
  'ok',
  'error',
] as const;

const inList = (values: readonly string[]) => values.map((v) => `'${v}'`).join(', ');

export const notificationLog = pgTable(
  'notification_log',
  {
    planId: uuid('plan_id')
      .notNull()
      .references(() => commutePlans.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    sequence: smallint('sequence').notNull(),
    deviceId: owner(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
    /** When Expo accepted the message (a ticket came back); null if never sent. */
    sentAt: timestamp('sent_at', { withTimezone: true, mode: 'string' }),
    /**
     * pending: inserted, send in progress. sent: Expo gave a ticket. suppressed: quiet hours or
     * cap, never sent. failed: never reached Expo or Expo refused it. ok / error: the receipt.
     */
    status: text('status').notNull(),
    /** Expo ticket id, used to fetch the receipt. */
    ticketId: text('ticket_id'),
    /** Error code only (e.g. DeviceNotRegistered, no_token); never message text. */
    error: text('error'),
  },
  (t) => [
    primaryKey({ columns: [t.planId, t.kind, t.sequence] }),
    index('notification_log_device_sent').on(t.deviceId, t.sentAt),
    index('notification_log_status_sent').on(t.status, t.sentAt),
    check('notification_log_kind', sql.raw(`kind in (${inList(NOTIFICATION_KINDS)})`)),
    check('notification_log_status', sql.raw(`status in (${inList(NOTIFICATION_STATUSES)})`)),
  ],
);

// ---- Trip positions (founder decision 2026-12-07; first slice of Ride mode, CLAUDE.md §2.4,
// §9, §10.5). The latest position the phone sent for one outbound commute, inside its trip
// window, so the monitor can re-plan from where the student is. One row per plan, replaced on
// every send: no history. Deleted when the trip ends (monitor) and after 24 h at the latest
// (retention). Never logged; never in a push.

export const tripPositions = pgTable('trip_positions', {
  planId: uuid('plan_id')
    .primaryKey()
    .references(() => commutePlans.id, { onDelete: 'cascade' }),
  deviceId: owner(),
  lat: doublePrecision('lat').notNull(),
  lon: doublePrecision('lon').notNull(),
  /** Horizontal accuracy in metres, as the phone reported it. */
  accuracyM: doublePrecision('accuracy_m').notNull(),
  /** When the phone took the fix. */
  recordedAt: timestamp('recorded_at', { withTimezone: true, mode: 'string' }).notNull(),
  /** When the server stored it (server clock). */
  receivedAt: timestamp('received_at', { withTimezone: true, mode: 'string' }).notNull(),
});
