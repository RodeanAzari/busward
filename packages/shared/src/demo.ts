import { z } from 'zod';
import {
  AlertsResponse,
  DeparturesResponse,
  Places,
  ScheduleItemsResponse,
  SettingsResponse,
  StopsResponse,
  TodayResponse,
  TripVehicleResponse,
} from './api.ts';

// Demo mode (CLAUDE.md §2.4 checklist #13, §12.1): everything the app shows in demo mode,
// bundled with the app. It is generated, never hand-written: `pnpm demo:generate` runs the real
// server, planner and monitor over a real captured LTC fixture with a fake clock and records the
// API's own answers. The app shifts every instant by (demo start − `anchor`) so the commute is
// always a few minutes ahead of the viewer, wherever and whenever they are.

const Instant = z.iso.datetime();

/** What POST /v1/trips/vehicle said about a bus at one moment; its route is in `trips`. */
export const DemoVehicle = TripVehicleResponse.omit({ trip: true });
export type DemoVehicle = z.infer<typeof DemoVehicle>;

export const DemoFrame = z.strictObject({
  /** The fake clock when this frame was recorded; frames are in time order. */
  at: Instant,
  today: TodayResponse,
  /** GET /v1/departures answers for the demo's stops, keyed by stop_id. */
  departures: z.record(z.string(), DeparturesResponse),
  /** GET /v1/alerts for the demo's routes. */
  alerts: AlertsResponse,
  /** The live bus of the trip to campus and of its backup, keyed by trip_id (Map tab). */
  vehicles: z.record(z.string(), DemoVehicle),
});
export type DemoFrame = z.infer<typeof DemoFrame>;

/** A push the server would have sent during the recording, as the lock screen shows it. */
export const DemoMessage = z.strictObject({
  at: Instant,
  kind: z.enum(['heads_up', 'leave_now', 'update', 'no_route']),
  title: z.string().min(1),
  body: z.string().min(1),
  /** The commute it was about: what the "I missed it" button reports (§5.3). */
  plan_id: z.uuid(),
  /** The push carried the "I missed it" button (the server's leave-now category). */
  missed_action: z.boolean(),
});
export type DemoMessage = z.infer<typeof DemoMessage>;

export const DemoData = z.strictObject({
  /** Bump when the shape changes; the app refuses data with another version. */
  version: z.literal(3),
  /** Where the data came from, for the About text and the review notes. */
  source: z.strictObject({
    fixture: z.string().min(1),
    captured_at: Instant,
    generated_at: Instant,
  }),
  /** The instant that maps to "demo start" on the viewer's phone. */
  anchor: Instant,
  places: Places,
  schedule: ScheduleItemsResponse,
  settings: SettingsResponse,
  /** Only the stops the demo uses, so the bundle stays small. */
  stops: StopsResponse,
  /**
   * POST /v1/trips/vehicle for every bus the demo can put on the map, keyed by trip_id, answered
   * with no live feed: its route, timetable times and no position. Also the answer once the
   * recording is over, so an old position is never replayed as live.
   */
  trips: z.record(z.string(), TripVehicleResponse),
  frames: z.array(DemoFrame).min(1),
  messages: z.array(DemoMessage),
});
export type DemoData = z.infer<typeof DemoData>;
