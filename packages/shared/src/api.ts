import { z } from 'zod';

/** Every API error has this shape (CLAUDE.md §7.2). Never includes stack traces or internal IDs. */
export const ErrorResponse = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
});
export type ErrorResponse = z.infer<typeof ErrorResponse>;

export const HealthResponse = z.object({
  status: z.literal('ok'),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

/**
 * Feed freshness and static feed version (CLAUDE.md §7.2, §5.5).
 * `static_feed_version` is the loaded version in force today (America/Toronto); null when none
 * covers today or it could not be read. Null always means "unknown", never "fine".
 */
export const StatusResponse = z.object({
  database: z.enum(['ok', 'unreachable']),
  static_feed_version: z.string().nullable(),
  realtime_feed_age_seconds: z.number().int().nonnegative().nullable(),
});
export type StatusResponse = z.infer<typeof StatusResponse>;

/**
 * Feed health for the external uptime monitor (CLAUDE.md §5.5; DECISIONS 2026-12-08). 200 with
 * `status: ok`, or 503 with `status: unhealthy` and the failing check named. Real-time:
 * `starting` (nothing received yet, just after boot) and `quiet` (overnight, no service) count
 * as healthy. Static: `unknown` means the version in force could not be read.
 */
export const RealtimeFeedCheck = z.enum(['ok', 'starting', 'quiet', 'down', 'not_polling']);
export type RealtimeFeedCheck = z.infer<typeof RealtimeFeedCheck>;
export const StaticFeedCheck = z.enum(['ok', 'invalid', 'not_covering_today', 'unknown']);
export type StaticFeedCheck = z.infer<typeof StaticFeedCheck>;
export const FeedHealthResponse = z.object({
  status: z.enum(['ok', 'unhealthy']),
  realtime: RealtimeFeedCheck,
  static: StaticFeedCheck,
});
export type FeedHealthResponse = z.infer<typeof FeedHealthResponse>;

// ---- Devices, settings, places, schedule, feedback, stops (CLAUDE.md §7.2, §10.3).
// Requests are strict objects: unknown fields are rejected. Limits follow §10.3.
// Responses are plain objects, which drop unknown fields: an app build parses answers from a
// newer server that added a field (§7.2 "additive changes only within /v1"). A schema used both
// ways (settings, places, schedule items) has a strict request form and a plain response form.

const IsoDate = z.iso.date();
/** Seconds after local (America/Toronto) midnight. */
const SecondsOfDay = z.int().min(0).max(86_399);

export const Platform = z.enum(['ios', 'android']);
export type Platform = z.infer<typeof Platform>;

export const CreateDeviceRequest = z.strictObject({
  platform: Platform,
  app_version: z
    .string()
    .max(20)
    .regex(/^[0-9A-Za-z.+-]+$/),
});
export type CreateDeviceRequest = z.infer<typeof CreateDeviceRequest>;

/** `secret` is returned once; the app sends it as `Authorization: Bearer <secret>`. */
export const CreateDeviceResponse = z.object({
  device_id: z.uuid(),
  secret: z.string(),
});
export type CreateDeviceResponse = z.infer<typeof CreateDeviceResponse>;

export const PushTokenRequest = z.strictObject({
  push_token: z
    .string()
    .max(200)
    .regex(/^Expo(nent)?PushToken\[[A-Za-z0-9_-]+\]$/),
  platform: Platform,
});
export type PushTokenRequest = z.infer<typeof PushTokenRequest>;

const quietHoursFields = { start_secs: SecondsOfDay, end_secs: SecondsOfDay };
const quietHoursDiffer = [
  (q: { start_secs: number; end_secs: number }) => q.start_secs !== q.end_secs,
  { message: 'start and end must differ' },
] as const;
const QuietHours = z.strictObject(quietHoursFields).refine(...quietHoursDiffer);

/** Settings the user edits (§5.1). Quiet hours may wrap midnight (start after end). */
export const SettingsUpdate = z.strictObject({
  arrive_buffer_min: z.int().min(0).max(60),
  heads_up_min: z.int().min(1).max(60),
  home_gap_min: z.int().min(30).max(720),
  quiet_hours: QuietHours.nullable(),
  show_class_names: z.boolean(),
});
export type SettingsUpdate = z.infer<typeof SettingsUpdate>;

export const SettingsResponse = z.object({
  ...SettingsUpdate.shape,
  quiet_hours: z
    .object(quietHoursFields)
    .refine(...quietHoursDiffer)
    .nullable(),
  /** No alerts before this date; they resume on it. Null when not paused. */
  paused_until: IsoDate.nullable(),
});
export type SettingsResponse = z.infer<typeof SettingsResponse>;

/** Pause alerts until a date (alerts resume on it), or null to resume now. */
export const PauseRequest = z.strictObject({ until: IsoDate.nullable() });
export type PauseRequest = z.infer<typeof PauseRequest>;

/** A skip (§2.4 item 8): one schedule item on one date, or the whole date when item_id is null. */
export const Skip = z.object({ date: IsoDate, item_id: z.uuid().nullable() });
export type Skip = z.infer<typeof Skip>;

/** POST and DELETE /v1/skips. Omitting item_id means the whole date. */
export const SkipRequest = z.strictObject({
  date: IsoDate,
  item_id: z.uuid().nullable().default(null),
});
export type SkipRequest = z.input<typeof SkipRequest>;

/** GET /v1/skips: skips from today (Toronto) on, by date. */
export const SkipsResponse = z.object({ skips: z.array(Skip) });
export type SkipsResponse = z.infer<typeof SkipsResponse>;

/** POST /v1/plans/:id/skip: the commute, now SKIPPED, and the skips it added (none for a return). */
export const SkipPlanResponse = z.object({
  id: z.uuid(),
  state: z.literal('SKIPPED'),
  skips: z.array(Skip),
});
export type SkipPlanResponse = z.infer<typeof SkipPlanResponse>;

const placeFields = {
  stop_id: z.string().min(1).max(64),
  walk_minutes: z.int().min(0).max(60).default(4),
  label: z.string().trim().min(1).max(40).nullable().default(null),
};
export const Place = z.strictObject(placeFields);
export type Place = z.infer<typeof Place>;
const PlaceResponse = z.object(placeFields);

const stopsDistinct = [
  (ps: { stop_id: string }[]) => new Set(ps.map((p) => p.stop_id)).size === ps.length,
  { message: 'stops must not repeat' },
] as const;

/** Home stops, replaced as a whole list (at most three, no repeats): PUT /v1/places. */
export const Places = z.strictObject({
  places: z
    .array(Place)
    .max(3)
    .refine(...stopsDistinct),
});
export type Places = z.infer<typeof Places>;

/** GET and PUT /v1/places answer with the list as saved. */
export const PlacesResponse = z.object({
  places: z
    .array(PlaceResponse)
    .max(3)
    .refine(...stopsDistinct),
});
export type PlacesResponse = z.infer<typeof PlacesResponse>;

export const MAX_SCHEDULE_ITEMS = 60;

const ScheduleItemFields = z.strictObject({
  label: z.string().trim().min(1).max(40),
  /** Format only until the checked building list lands (M2). */
  building_code: z
    .string()
    .max(8)
    .regex(/^[A-Za-z0-9&]+$/),
  room: z.string().trim().min(1).max(20).nullable().default(null),
  /** ISO weekdays, 1 = Monday. */
  weekdays: z
    .array(z.int().min(1).max(7))
    .min(1)
    .max(7)
    .refine((d) => new Set(d).size === d.length, { message: 'weekdays must not repeat' }),
  start_secs: SecondsOfDay,
  end_secs: z.int().min(1).max(86_400),
  first_date: IsoDate,
  last_date: IsoDate,
  interval_weeks: z.int().min(1).max(4).default(1),
  exdates: z
    .array(IsoDate)
    .max(60)
    .refine((d) => new Set(d).size === d.length, { message: 'dates must not repeat' })
    .default([]),
  kind: z.enum(['class', 'exam', 'custom']).default('class'),
});

export const ScheduleItemInput = ScheduleItemFields.refine((i) => i.end_secs > i.start_secs, {
  path: ['end_secs'],
  message: 'must be after start',
}).refine((i) => i.last_date >= i.first_date, {
  path: ['last_date'],
  message: 'must not be before first_date',
});
export type ScheduleItemInput = z.input<typeof ScheduleItemInput>;

export const ScheduleItem = z.object({ ...ScheduleItemFields.shape, id: z.uuid() });
export type ScheduleItem = z.infer<typeof ScheduleItem>;

export const ScheduleItemsResponse = z.object({ items: z.array(ScheduleItem) });
export type ScheduleItemsResponse = z.infer<typeof ScheduleItemsResponse>;

export const FeedbackRequest = z.strictObject({
  plan_id: z.uuid(),
  verdict: z.enum(['right', 'bus_late', 'bus_full', 'bus_never_came']),
});
export type FeedbackRequest = z.infer<typeof FeedbackRequest>;

export const StopsResponse = z.object({
  feed_version: z.string(),
  stops: z.array(
    z.object({
      stop_id: z.string(),
      code: z.string().nullable(),
      name: z.string(),
      lat: z.number(),
      lon: z.number(),
    }),
  ),
});
export type StopsResponse = z.infer<typeof StopsResponse>;

/** GET /v1/alerts?routes=02,13 (CLAUDE.md §2.4 #7, §7.2). Route IDs as in the GTFS feed. */
export const AlertsQuery = z.strictObject({
  routes: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,20}(,[A-Za-z0-9_-]{1,20}){0,19}$/)
    .transform((s) => new Set(s.split(','))),
});

/**
 * LTC service alerts active now on the requested routes. `as_of` is the alerts feed's own
 * timestamp, so the app can say how fresh it is.
 */
export const AlertsResponse = z.object({
  as_of: z.string(),
  alerts: z.array(
    z.object({
      id: z.string(),
      header: z.string(),
      description: z.string(),
      cause: z.string(),
      effect: z.string(),
      severity: z.string(),
      /** The period active now; null bounds are open. */
      starts_at: z.string().nullable(),
      ends_at: z.string().nullable(),
      route_ids: z.array(z.string()),
      stop_ids: z.array(z.string()),
    }),
  ),
});
export type AlertsResponse = z.infer<typeof AlertsResponse>;

/**
 * How buses of this route and direction have run at this stop in this hour, on past weekdays
 * (P2-1; DECISIONS 2026-12-24 "Reliability figures").
 */
export const Reliability = z.object({
  /** Share that left over 5 min late. Smoothed, and high values overstate: show rough words. */
  late_share: z.number().min(0).max(1),
  /** How many weekdays it was counted on. */
  weekdays: z.number().int().positive(),
});
export type Reliability = z.infer<typeof Reliability>;

const TodayLeg = z.object({
  trip_id: z.string(),
  route_id: z.string(),
  service_date: z.string(),
  from_stop_id: z.string(),
  to_stop_id: z.string(),
  depart_at: z.string(),
  arrive_at: z.string(),
  /**
   * At the boarding stop; null on weekends and holidays and where too few trips were seen.
   * GET /v1/today only. Added 2026-12-24; optional so answers from servers before it still parse.
   */
  reliability: Reliability.nullable().optional(),
});
const TodayOption = z.object({
  kind: z.enum(['direct', 'transfer']),
  leave_at: z.string(),
  door_arrival_at: z.string(),
  legs: z.array(TodayLeg).min(1),
});
export type TodayOption = z.infer<typeof TodayOption>;

const TodayBackup = z.object({ option: TodayOption, minutes_late: z.number().int() });

/** Why a forecast uses the timetable (§5.5). */
export const ScheduledReason = z.enum([
  /** The feed is fresh but has no prediction for this bus at the boarding stop. */
  'no_live_data',
  /** The latest feed is older than the staleness threshold (120 s). */
  'feed_stale',
  /** This server process has received no feed. */
  'feed_unavailable',
]);
export type ScheduledReason = z.infer<typeof ScheduledReason>;

const ForecastTimes = z.object({
  /** The option's first bus. */
  trip_id: z.string(),
  /** Departure from the boarding stop: the live prediction when `time_source` is "live". */
  departs_at: z.string(),
  /** §5.3: departs_at − walk − 1 min margin; what the next alert is based on. */
  leave_at: z.string(),
  door_arrival_at: z.string(),
  /** Why this option no longer works; null when it does. */
  problem: z.enum(['canceled', 'skipped', 'transfer', 'passed']).nullable(),
});
/** The monitor's forecast for one option. A timetabled time always says why (§5.5). */
const TodayForecast = z.discriminatedUnion('time_source', [
  ForecastTimes.extend({ time_source: z.literal('live'), scheduled_reason: z.null() }),
  ForecastTimes.extend({ time_source: z.literal('scheduled'), scheduled_reason: ScheduledReason }),
]);
export type TodayForecast = z.infer<typeof TodayForecast>;

/**
 * The live monitor's view of an outbound commute it has started on (§5.3). `phase`, `told`,
 * `primary` and `backup` are the state in force: what the student was last told, counting a
 * send already recorded but not yet saved. `forecast` is made when the response is, from the
 * latest feed, with the monitor's own rule (the same answer its next tick would get).
 */
export const TodayMonitor = z.object({
  phase: z.enum(['MONITORING', 'HEADS_UP_SENT', 'REPLANNED', 'LEAVE_SENT', 'DONE', 'EXPIRED']),
  /** The leave time and bus in the last alert; null before the first one. */
  told: z.object({ leave_at: z.string(), trip_id: z.string() }).nullable(),
  /** The buses being watched (timetabled times); differ from the plan's after a switch. */
  primary: TodayOption,
  backup: TodayBackup.nullable(),
  forecast: z.object({
    /** When the forecast was made (server clock). */
    as_of: z.string(),
    /** Header time of the feed used; null when none was used (stale or unavailable). */
    realtime_as_of: z.string().nullable(),
    primary: TodayForecast,
    backup: TodayForecast.nullable(),
  }),
});
export type TodayMonitor = z.infer<typeof TodayMonitor>;

/** Why the walks are longer today: what the forecast expects, and the minutes added in all. */
export const TodayWeather = z.object({
  precip: z.enum(['rain', 'snow', 'freezing']),
  extra_min: z.number().int().positive(),
});
export type TodayWeather = z.infer<typeof TodayWeather>;

/**
 * GET /v1/today (CLAUDE.md §7.2): today's commutes (Toronto date) in time order. The plan
 * fields (`leave_at`, `primary`, `backup`, …) are timetabled, and `times` says so. Live data is
 * in `monitor`, set once the live monitor has started on a commute (null before that, and for
 * returns, skipped and no-route commutes). `campus_data` is "stand_in" when a
 * commute's building is not one a founder has checked, so its stops and walks are estimates.
 */
export const TodayResponse = z.object({
  date: z.string(),
  times: z.literal('scheduled'),
  campus_data: z.enum(['stand_in', 'verified']),
  commutes: z.array(
    z.object({
      id: z.uuid(),
      item_id: z.uuid(),
      kind: z.enum(['outbound', 'return']),
      state: z.string(),
      /** Outbound: class start − arrive buffer. Return: when the last class ends. */
      target_at: z.string(),
      leave_at: z.string().nullable(),
      primary: TodayOption.nullable(),
      backup: TodayBackup.nullable(),
      safe: TodayOption.nullable(),
      walk_instead_minutes: z.number().int().nullable(),
      /** Return trips: the next buses home, then tonight's last bus. */
      next: z.array(TodayOption),
      last_bus: TodayOption.nullable(),
      /** Added 2026-11-26; optional so answers from servers before it still parse. */
      monitor: TodayMonitor.nullable().optional(),
      /**
       * Walking minutes from the phone's latest trip position to the boarding stop of the bus
       * being watched ("You're 6 min from your stop"), while that position is fresh (≤ 2 min
       * old, accuracy ≤ 100 m) and the bus has not left; null otherwise. Added 2026-12-07;
       * optional so answers from servers before it still parse.
       */
      position_walk_min: z.number().int().nonnegative().nullable().optional(),
      /**
       * Outbound commutes being monitored: the walking minutes added for precipitation in the
       * forecast (P2-5), already in the monitor's leave and arrival times; null without any.
       * Added 2026-12-08; optional so answers from servers before it still parse.
       */
      weather: TodayWeather.nullable().optional(),
      /**
       * Outbound, while the planned bus is the one being taken and `safe` is an earlier one: true
       * when at least a fifth of past buses reached the campus stop in that hour late enough to
       * miss the class's start. Left out when there is nothing to judge by. Changes no alert.
       * Added 2026-12-24.
       */
      often_late: z.boolean().optional(),
    }),
  ),
});
export type TodayResponse = z.infer<typeof TodayResponse>;

/** At most this many origin stops in one request (the app sends up to 8 nearby stops). */
export const NEXT_TRIP_MAX_STOPS = 10;
/** Origin walks longer than this are refused: "Stops near me" reaches 1 km, a 17 min walk. */
export const NEXT_TRIP_MAX_WALK_MIN = 20;

/**
 * POST /v1/schedule-items/:id/next-trip (founder decision 2026-12-08): the buses that get the
 * student to that class today, from where they are now. The phone sends either the stops near
 * it, each with the walk to it, worked out on the phone (never coordinates), or "home" for the
 * device's home stops. Nothing in the request is stored or logged.
 */
export const NextTripRequest = z.discriminatedUnion('from', [
  z.strictObject({ from: z.literal('home') }),
  z.strictObject({
    from: z.literal('nearby'),
    stops: z
      .array(
        z.strictObject({
          stop_id: z.string().min(1).max(100),
          walk_minutes: z.int().min(0).max(NEXT_TRIP_MAX_WALK_MIN),
        }),
      )
      .min(1)
      .max(NEXT_TRIP_MAX_STOPS),
  }),
]);
export type NextTripRequest = z.infer<typeof NextTripRequest>;

/** One way to get to the class: the timetabled option, its forecast now, minutes late (≥ 0). */
const NextTripChoice = z.object({
  option: TodayOption,
  forecast: TodayForecast,
  minutes_late: z.number().int().nonnegative(),
});
export type NextTripChoice = z.infer<typeof NextTripChoice>;

/**
 * The answer to NextTripRequest. `primary`: the latest bus that still gets there by
 * `target_at` (class start − arrive buffer), or, when none does, the one arriving soonest
 * before the class ends (then `minutes_late` > 0). `backup`: the next bus after it.
 * `walk_instead_minutes`: §5.2 step 6, from the primary's boarding stop. `status` "no_route":
 * no bus still to come gets there before the class ends. Errors: 404 not_found (not this
 * device's class), 409 not_today (not on today's plan: calendar, skip or pause),
 * 409 outside_window, 409 no_home_stop, 503 no_timetable.
 */
export const NextTripResponse = z.object({
  item_id: z.uuid(),
  as_of: z.iso.datetime(),
  /** Header time of the Trip Updates feed used; null when none was (stale or unavailable). */
  realtime_as_of: z.string().nullable(),
  class_start_at: z.iso.datetime(),
  target_at: z.iso.datetime(),
  status: z.enum(['planned', 'no_route']),
  primary: NextTripChoice.nullable(),
  backup: NextTripChoice.nullable(),
  walk_instead_minutes: z.number().int().nullable(),
});
export type NextTripResponse = z.infer<typeof NextTripResponse>;

/** GET /v1/departures?stop_id= (CLAUDE.md §7.2). A stop ID as in the GTFS feed. */
export const DeparturesQuery = z.strictObject({
  stop_id: z.string().min(1).max(100),
});

/**
 * Next departures at one stop (CLAUDE.md §7.2, §5.5), sorted by `expected_at`.
 * - `time_source` "live": `expected_at` is LTC's prediction; "scheduled": it is the timetable.
 * - `status`: "scheduled" (no live data for this trip), "on_time" / "late" (≥ 3 min) /
 *   "early" (≥ 1 min) from a live prediction, "cancelled" (trip cancelled) or "skipped" (the
 *   bus will not stop here). Cancelled and skipped keep the timetabled time.
 * - `delay_minutes`: live only; positive is late.
 * - `realtime`: "live" when a fresh Trip Updates feed was used, "stale" when the latest is
 *   older than 120 s (all times are then timetabled), "unavailable" when there is none.
 */
export const DeparturesResponse = z.object({
  stop_id: z.string(),
  as_of: z.string(),
  realtime: z.enum(['live', 'stale', 'unavailable']),
  /** Header time of the Trip Updates feed used; null unless `realtime` is "live". */
  realtime_as_of: z.string().nullable(),
  departures: z.array(
    z.object({
      trip_id: z.string(),
      route_id: z.string(),
      route_short_name: z.string().nullable(),
      headsign: z.string().nullable(),
      service_date: z.string(),
      scheduled_at: z.string(),
      expected_at: z.string(),
      time_source: z.enum(['live', 'scheduled']),
      status: z.enum(['scheduled', 'on_time', 'late', 'early', 'cancelled', 'skipped']),
      delay_minutes: z.number().int().nullable(),
      /**
       * Past lateness at this stop; null on weekends and holidays and where too few trips were
       * seen. Added 2026-12-24; optional so answers from servers before it still parse.
       */
      reliability: Reliability.nullable().optional(),
    }),
  ),
});
export type DeparturesResponse = z.infer<typeof DeparturesResponse>;

/** POST /v1/plans/:id/missed: the commute after "I missed it" (CLAUDE.md §5.3). */
export const MissedResponse = z.object({
  id: z.uuid(),
  /** Monitor state: usually REPLANNED (alert coming) or LEAVE_SENT (leave now); EXPIRED if no bus is left. */
  state: z.string(),
  /** Scheduled time to leave home for the bus now planned. */
  leave_at: z.iso.datetime(),
});
export type MissedResponse = z.infer<typeof MissedResponse>;

/**
 * POST /v1/plans/:id/position (founder decision 2026-12-07; first slice of Ride mode at the
 * "While using" level): the phone's latest position during an outbound commute's trip window
 * (20 min before its leave time until arrival), so the server re-plans from where the student
 * is. 204 when stored; 404 not_found (not this device's plan); 409 outside_trip_window;
 * 400 invalid_request, including `recorded_at` more than 2 min old or more than 30 s ahead of
 * the server clock. Only the latest position per commute is kept, and only during the trip.
 */
export const TripPositionRequest = z.strictObject({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  /** Horizontal accuracy in metres (radius), as the platform reports it. */
  accuracy_m: z.number().min(0).max(5000),
  /** When the fix was taken. */
  recorded_at: z.iso.datetime({ offset: true }),
});
export type TripPositionRequest = z.infer<typeof TripPositionRequest>;

/**
 * GET /v1/plans/:id/vehicle (Phase 2 map, CLAUDE.md §2.4 F3; DECISIONS 2026-12-08): the
 * student's bus for one of the device's own commutes, for the Map tab. `trip` is the first bus
 * of the plan in force (the first leg of a transfer); null when the commute has no bus (a
 * return trip or no route). `path` is the stops it calls at from boarding to alighting, in
 * order (stop positions, not the street path; empty when the timetable no longer has the trip).
 * `shape` (added 2026-12-08) is the street path the bus drives between those two stops, from
 * the feed's shapes.txt; null when the trip has no usable shape (draw `path` instead), and
 * absent from servers older than the field.
 * `vehicle` is LTC's live position of the bus running that trip, null with `reason` when there
 * is none: never a position worked out from the timetable (§5.5). 404 not_found for a plan that
 * is not this device's.
 */
export const PlanVehicleResponse = z.object({
  plan_id: z.uuid(),
  /** Server clock when the answer was made. */
  as_of: z.iso.datetime(),
  trip: z
    .object({
      trip_id: z.string(),
      route_id: z.string(),
      route_short_name: z.string().nullable(),
      service_date: IsoDate,
      from_stop_id: z.string(),
      to_stop_id: z.string(),
      path: z.array(z.object({ stop_id: z.string(), lat: z.number(), lon: z.number() })),
      shape: z
        .array(z.object({ lat: z.number(), lon: z.number() }))
        .min(2)
        .nullable()
        .optional(),
    })
    .nullable(),
  vehicle: z
    .object({
      lat: z.number().min(-90).max(90),
      lon: z.number().min(-180).max(180),
      /** Degrees clockwise from north; null when LTC does not send it. */
      bearing: z.number().nullable(),
      /** When LTC measured the position. */
      recorded_at: z.iso.datetime(),
      /** Seconds between `recorded_at` and `as_of`; never over 120 (older is no position). */
      age_seconds: z.int().nonnegative(),
      /**
       * `on_this_trip`: the bus is running the planned trip. `finishing_previous_trip`: the bus
       * LTC named for the planned trip is still on the trip before it in its block (DECISIONS
       * 2026-12-08); say so: it is not on its way to the student yet. Defaults to `on_this_trip`
       * for a server from before this field, which matched only buses on the planned trip.
       */
      status: z.enum(['on_this_trip', 'finishing_previous_trip']).default('on_this_trip'),
    })
    .nullable(),
  /** Why `vehicle` is null; null when it is set. */
  reason: z
    .enum([
      'no_trip',
      'feed_unavailable',
      'feed_stale',
      'canceled',
      'not_tracked',
      'position_stale',
    ])
    .nullable(),
  /**
   * "Where's my bus" (design 08; DECISIONS 2026-12-08): the bus's progress to the boarding stop.
   * Null when `trip` is null or the timetable no longer has the trip (and from a server from
   * before this field).
   */
  progress: z
    .object({
      /** `passed`: the bus has left the boarding stop. `skipped`, `canceled`: LTC says so. */
      boarding: z.enum(['upcoming', 'passed', 'skipped', 'canceled']),
      /** When the bus should leave the boarding stop; null unless `upcoming`. */
      departure: z
        .object({
          at: z.iso.datetime(),
          scheduled_at: z.iso.datetime(),
          /** From LTC's live prediction; false means the timetable, labelled so (§5.5). */
          live: z.boolean(),
        })
        .nullable(),
      /**
       * Stops the bus still calls at up to and including the boarding stop (1: the boarding stop
       * is next), counted from `next_stop_id`. Only while a live bus is on the planned trip;
       * null otherwise (no live bus, finishing its previous trip, or not `upcoming`).
       */
      stops_away: z.int().positive().nullable(),
      next_stop_id: z.string().nullable(),
      /**
       * Design 08's stop list, in trip order. With a live bus on the planned trip: the last stop
       * it passed, each stop from `next` to the boarding stop (skipped ones included), then the
       * alighting stop; otherwise the boarding and alighting stops only. Null unless `upcoming`
       * (and from a server from before this field).
       */
      stops: z
        .array(
          z.object({
            stop_id: z.string(),
            stop_sequence: z.int(),
            /** `next`: the stop the bus reaches next. `skipped`: LTC says it will not stop. */
            state: z.enum(['passed', 'next', 'upcoming', 'skipped']),
            /** Departure (arrival at the alighting stop); null for `passed` and `skipped`. */
            at: z.iso.datetime().nullable(),
            /** `at` is LTC's live prediction; false means the timetable (§5.5). */
            live: z.boolean(),
            role: z.enum(['boarding', 'alighting']).nullable(),
          }),
        )
        .nullable()
        .default(null),
    })
    .nullable()
    .default(null),
});
export type PlanVehicleResponse = z.infer<typeof PlanVehicleResponse>;

/**
 * POST /v1/trips/vehicle (Map tab, founder decision 2026-12-09): the route and live bus for one
 * bus the phone is showing (the next bus home, or the bus to a later class), named by its first
 * leg. Public LTC identifiers only; the phone's position is never sent. In the body, not the
 * URL: which bus a student takes is theirs (§7.2).
 */
export const TripVehicleRequest = z.strictObject({
  trip_id: z.string().min(1).max(100),
  service_date: IsoDate,
  from_stop_id: z.string().min(1).max(100),
  to_stop_id: z.string().min(1).max(100),
});
export type TripVehicleRequest = z.infer<typeof TripVehicleRequest>;

/** The answer to TripVehicleRequest: as GET /v1/plans/:id/vehicle, without a plan. */
export const TripVehicleResponse = PlanVehicleResponse.omit({ plan_id: true });
export type TripVehicleResponse = z.infer<typeof TripVehicleResponse>;

const Instant = z.iso.datetime();

/**
 * GET /v1/devices/me/export (CLAUDE.md §7.2, §9 "User control"): everything held for the
 * calling device, one key per table. Never the secret hash. Feedback the retention job has
 * already unlinked from the device is no longer the device's, so it is not included. `plan`
 * and `monitor` are the engine's stored JSON, as held.
 */
export const DeviceExport = z.object({
  exported_at: Instant,
  device: z.object({
    id: z.uuid(),
    platform: Platform,
    push_token: z.string().nullable(),
    app_version: z.string(),
    created_at: Instant,
    last_seen_at: Instant,
  }),
  settings: SettingsResponse,
  places: z.array(PlaceResponse),
  schedule_items: z.array(ScheduleItem),
  skips: z.array(Skip),
  commute_plans: z.array(
    z.object({
      id: z.uuid(),
      service_date: IsoDate,
      item_id: z.uuid(),
      kind: z.enum(['outbound', 'return']),
      state: z.string(),
      target_at: Instant,
      leave_at: Instant.nullable(),
      plan: z.json(),
      monitor: z.json().nullable(),
      feed_version_id: z.int(),
      updated_at: Instant,
    }),
  ),
  notification_log: z.array(
    z.object({
      plan_id: z.uuid(),
      kind: z.string(),
      sequence: z.int(),
      created_at: Instant,
      sent_at: Instant.nullable(),
      status: z.string(),
      ticket_id: z.string().nullable(),
      error: z.string().nullable(),
    }),
  ),
  feedback: z.array(
    z.object({
      id: z.uuid(),
      plan_id: z.uuid().nullable(),
      verdict: FeedbackRequest.shape.verdict,
      created_at: Instant,
    }),
  ),
  /**
   * The latest position sent for each commute still in its trip window (none once the trip
   * ends). Added 2026-12-07; optional so answers from servers before it still parse.
   */
  trip_positions: z
    .array(
      z.object({
        plan_id: z.uuid(),
        lat: z.number(),
        lon: z.number(),
        accuracy_m: z.number(),
        recorded_at: Instant,
        received_at: Instant,
      }),
    )
    .optional(),
});
export type DeviceExport = z.infer<typeof DeviceExport>;

const DateRange = z.object({ start: IsoDate, end: IsoDate });
const NamedDateRange = DateRange.extend({ name: z.string() });

/**
 * GET /v1/campus/:id (CLAUDE.md §7.2, §4.5): the campus's buildings and academic calendar, as
 * in data/campus (unverified until a founder checks them, H5). Dates are inclusive.
 */
export const CampusResponse = z.object({
  campus_id: z.string(),
  buildings: z.array(
    z.object({
      code: z.string(),
      name: z.string(),
      lat: z.number(),
      lon: z.number(),
      aliases: z.array(z.string()),
    }),
  ),
  calendar: z.object({
    source_url: z.url(),
    checked_on: IsoDate,
    academic_years: z.array(
      z.object({
        id: z.string(),
        terms: z.array(
          z.object({
            id: z.string(),
            kind: z.enum(['fall', 'winter', 'summer']),
            name: z.string(),
            classes: DateRange,
            reading_week: DateRange.nullable(),
          }),
        ),
        summer_sessions: z.array(
          z.object({ id: z.string(), name: z.string(), classes: DateRange }),
        ),
        no_class_days: z.array(NamedDateRange),
        exam_periods: z.array(NamedDateRange),
      }),
    ),
  }),
});
export type CampusResponse = z.infer<typeof CampusResponse>;
