// Parse and validate a GTFS static zip into typed rows (CLAUDE.md §4.1–§4.3, §5.5).
// A feed that fails any check is rejected whole, so the previous version stays live.

import { unzipSync } from 'fflate';
import { z } from 'zod';
import { forEachCsvRow } from './csv.ts';
import type { CalendarException, CalendarRule } from './service.ts';

export const TRANSIT_TIMEZONE = 'America/Toronto';

export interface FeedInfo {
  version: string;
  start: Temporal.PlainDate;
  end: Temporal.PlainDate;
}
export interface Route {
  routeId: string;
  shortName: string;
  longName: string;
  type: number;
  color: string | null;
}
export interface Stop {
  stopId: string;
  code: string | null;
  name: string;
  lat: number;
  lon: number;
  locationType: number;
  parentStation: string | null;
}
export interface Trip {
  tripId: string;
  routeId: string;
  serviceId: string;
  headsign: string | null;
  directionId: 0 | 1 | null;
  blockId: string | null;
  shapeId: string | null;
}
export interface StopTime {
  tripId: string;
  stopSequence: number;
  stopId: string;
  /** Seconds after the service day origin; may exceed 86 400. */
  arrivalSecs: number;
  departureSecs: number;
  /** 0 regular, 1 none, 2 phone agency, 3 ask driver. */
  pickupType: number;
  dropOffType: number;
}
/** A shapes.txt shape: the street path a trip's bus drives, in shape_pt_sequence order. */
export interface Shape {
  shapeId: string;
  points: { lat: number; lon: number }[];
}
export interface StaticFeed {
  info: FeedInfo;
  routes: Route[];
  stops: Stop[];
  trips: Trip[];
  stopTimes: StopTime[];
  calendar: CalendarRule[];
  calendarDates: CalendarException[];
}

export class FeedValidationError extends Error {
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    const shown = problems.slice(0, 20);
    const more =
      problems.length > shown.length ? `\n…and ${String(problems.length - shown.length)} more` : '';
    super(`GTFS static feed rejected:\n${shown.join('\n')}${more}`);
    this.name = 'FeedValidationError';
    this.problems = problems;
  }
}

/** "H:MM:SS" or "HH:MM:SS", hours may exceed 23, leading space allowed (LTC pads them). */
export function parseGtfsTime(text: string): number {
  const m = /^(\d{1,3}):([0-5]\d):([0-5]\d)$/.exec(text.trim());
  if (m === null) throw new Error(`bad GTFS time "${text}"`);
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/** "YYYYMMDD" to a date; rejects impossible dates such as 20260230. */
export function parseGtfsDate(text: string): Temporal.PlainDate {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(text.trim());
  if (m === null) throw new Error(`bad GTFS date "${text}"`);
  return Temporal.PlainDate.from(
    { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) },
    { overflow: 'reject' },
  );
}

// Column schemas: only the columns we use; others are ignored. Empty optional cells become null.
const req = z.string().trim().min(1);
const opt = z
  .string()
  .trim()
  .transform((s) => (s === '' ? null : s));
const int = (min: number, max: number, dflt?: number) =>
  z
    .string()
    .trim()
    .transform((s, ctx) => {
      if (s === '' && dflt !== undefined) return dflt;
      const n = Number(s);
      if (s === '' || !Number.isInteger(n) || n < min || n > max) {
        ctx.addIssue({
          code: 'custom',
          message: `expected an integer ${String(min)}–${String(max)}`,
        });
        return z.NEVER;
      }
      return n;
    });
const num = (min: number, max: number) =>
  z
    .string()
    .trim()
    .transform((s, ctx) => {
      const n = Number(s);
      if (s === '' || !Number.isFinite(n) || n < min || n > max) {
        ctx.addIssue({
          code: 'custom',
          message: `expected a number ${String(min)}–${String(max)}`,
        });
        return z.NEVER;
      }
      return n;
    });
const lift = <T>(fn: (s: string) => T) =>
  z.string().transform((s, ctx) => {
    try {
      return fn(s);
    } catch (e) {
      ctx.addIssue({ code: 'custom', message: (e as Error).message });
      return z.NEVER;
    }
  });
const time = lift(parseGtfsTime);
const date = lift(parseGtfsDate);
const flag = int(0, 1);

const Schemas = {
  'agency.txt': z.object({ agency_timezone: req }),
  'feed_info.txt': z.object({ feed_version: req, feed_start_date: date, feed_end_date: date }),
  'routes.txt': z.object({
    route_id: req,
    route_short_name: opt,
    route_long_name: opt,
    route_type: int(0, 1702),
    route_color: opt.optional(),
  }),
  'stops.txt': z.object({
    stop_id: req,
    stop_code: opt.optional(),
    stop_name: req,
    stop_lat: num(-90, 90),
    stop_lon: num(-180, 180),
    location_type: int(0, 4, 0).optional(),
    parent_station: opt.optional(),
  }),
  'trips.txt': z.object({
    trip_id: req,
    route_id: req,
    service_id: req,
    trip_headsign: opt.optional(),
    direction_id: opt.optional(),
    block_id: opt.optional(),
    shape_id: opt.optional(),
  }),
  'stop_times.txt': z.object({
    trip_id: req,
    stop_sequence: int(0, 1_000_000),
    stop_id: req,
    arrival_time: time,
    departure_time: time,
    pickup_type: int(0, 3, 0).optional(),
    drop_off_type: int(0, 3, 0).optional(),
  }),
  'calendar.txt': z.object({
    service_id: req,
    monday: flag,
    tuesday: flag,
    wednesday: flag,
    thursday: flag,
    friday: flag,
    saturday: flag,
    sunday: flag,
    start_date: date,
    end_date: date,
  }),
  'calendar_dates.txt': z.object({ service_id: req, date, exception_type: int(1, 2) }),
  // shape_dist_traveled is optional in GTFS and absent from LTC's feed (both shapes.txt and
  // stop_times.txt, checked on the 2026-11-11 zip), so it is not read (DECISIONS 2026-12-08).
  'shapes.txt': z.object({
    shape_id: req,
    shape_pt_lat: num(-90, 90),
    shape_pt_lon: num(-180, 180),
    shape_pt_sequence: int(0, 1_000_000),
  }),
} as const;
type FileName = keyof typeof Schemas;

const OPTIONAL_FILES = new Set<FileName>(['calendar.txt', 'calendar_dates.txt', 'shapes.txt']);
const MAX_PROBLEMS = 200;

/**
 * Largest total uncompressed size accepted (security review F3: a zip bomb must not exhaust
 * memory). The full LTC zip of 2026-11-11 unpacks to 31.0 MB (stop_times.txt 28.3 MB); this
 * leaves about 4x room while staying well inside the 1 GB server. fflate allocates each entry
 * at the size its zip header declares and never writes past it, so a header that lies cannot
 * make it use more than this sum.
 */
export const MAX_UNCOMPRESSED_BYTES = 128 * 1024 * 1024;

type Note = (problem: string) => void;

function problemCollector(): { problems: string[]; note: Note } {
  const problems: string[] = [];
  return {
    problems,
    note: (p) => {
      if (problems.length < MAX_PROBLEMS) problems.push(p);
    },
  };
}

/** Unzip the entries `wanted` accepts, refusing a zip whose accepted entries pass the cap. */
function unzipCapped(
  zip: Uint8Array,
  maxUncompressedBytes: number,
  wanted: (name: string) => boolean = () => true,
): Record<string, Uint8Array> {
  let files: Record<string, Uint8Array>;
  let declared = 0;
  try {
    // Entries are inflated one by one right after the filter accepts them, so stopping at the
    // first entry that passes the cap keeps what was inflated within it.
    files = unzipSync(zip, {
      filter: (entry) => {
        if (!wanted(entry.name)) return false;
        declared += entry.originalSize;
        return declared <= maxUncompressedBytes;
      },
    });
  } catch (e) {
    throw new FeedValidationError([`not a readable zip: ${(e as Error).message}`]);
  }
  if (declared > maxUncompressedBytes) {
    throw new FeedValidationError([
      `zip unpacks to more than ${String(maxUncompressedBytes)} bytes`,
    ]);
  }
  return files;
}

/**
 * Valid rows of one file, each passed through `map` as it is parsed, so a large file
 * (stop_times) never holds every parsed row and its mapped copy at the same time.
 */
function readRows<F extends FileName, T = z.output<(typeof Schemas)[F]>>(
  files: Record<string, Uint8Array>,
  note: Note,
  name: F,
  map: (row: z.output<(typeof Schemas)[F]>) => T = (row) => row as T,
): T[] {
  const bytes = files[name];
  if (bytes === undefined) {
    if (!OPTIONAL_FILES.has(name)) note(`${name}: missing`);
    return [];
  }
  const schema = Schemas[name];
  const shape = schema.shape as Record<string, z.ZodType>;
  let cols: (readonly [string, number])[] = [];
  const out: T[] = [];
  try {
    forEachCsvRow(
      new TextDecoder('utf-8', { fatal: true }).decode(bytes),
      (header) => {
        cols = Object.keys(shape).map((k) => [k, header.indexOf(k)] as const);
        for (const [k, i] of cols) {
          if (i < 0 && !shape[k]?.safeParse(undefined).success)
            note(`${name}: missing column ${k}`);
        }
      },
      (fields, _raw, line) => {
        const obj: Record<string, string> = {};
        for (const [k, i] of cols) if (i >= 0) obj[k] = fields[i] ?? '';
        const parsed = schema.safeParse(obj);
        if (parsed.success) out.push(map(parsed.data as z.output<(typeof Schemas)[F]>));
        else {
          const issue = parsed.error.issues[0];
          note(
            `${name} line ${String(line)}: ${String(issue?.path.join('.'))}: ${String(issue?.message)}`,
          );
        }
      },
    );
  } catch (e) {
    note(`${name}: ${(e as Error).message}`);
    return [];
  }
  return out;
}

/**
 * Largest shapes.txt accepted. LTC's of 2026-11-11 is 1.5 MB (49,567 points); this leaves 20x
 * room. Shapes have their own cap because they are not part of the feed parseStaticZip checks.
 */
export const MAX_SHAPES_BYTES = 32 * 1024 * 1024;

/**
 * The shapes of a GTFS static zip (shapes.txt; an empty list if the file is absent). Separate
 * from parseStaticZip so the planner, which parses whole feeds into memory, never holds shapes,
 * and so a bad shapes.txt never stops a feed loading (the map is optional; alerts are not).
 * Only shapes.txt is inflated. Throws FeedValidationError for a bad or oversized shapes.txt.
 */
export function parseShapesZip(
  zip: Uint8Array,
  { maxUncompressedBytes = MAX_SHAPES_BYTES }: { maxUncompressedBytes?: number } = {},
): Shape[] {
  const { problems, note } = problemCollector();
  const files = unzipCapped(zip, maxUncompressedBytes, (name) => name === 'shapes.txt');
  const byShape = new Map<string, { seq: number; lat: number; lon: number }[]>();
  for (const r of readRows(files, note, 'shapes.txt')) {
    const pt = { seq: r.shape_pt_sequence, lat: r.shape_pt_lat, lon: r.shape_pt_lon };
    const list = byShape.get(r.shape_id);
    if (list) list.push(pt);
    else byShape.set(r.shape_id, [pt]);
  }
  const shapes: Shape[] = [];
  for (const [shapeId, pts] of byShape) {
    pts.sort((a, b) => a.seq - b.seq);
    if (pts.length < 2) note(`shapes.txt: shape ${shapeId} has fewer than two points`);
    for (let i = 1; i < pts.length; i++) {
      if (pts[i]?.seq === pts[i - 1]?.seq) {
        note(`shapes.txt: shape ${shapeId} repeats shape_pt_sequence ${String(pts[i]?.seq)}`);
      }
    }
    shapes.push({ shapeId, points: pts.map((p) => ({ lat: p.lat, lon: p.lon })) });
  }
  if (problems.length > 0) throw new FeedValidationError(problems);
  return shapes;
}

/** Parse, validate and cross-check a GTFS static zip. Throws FeedValidationError listing every problem found (up to 200). */
export function parseStaticZip(
  zip: Uint8Array,
  { maxUncompressedBytes = MAX_UNCOMPRESSED_BYTES }: { maxUncompressedBytes?: number } = {},
): StaticFeed {
  const { problems, note } = problemCollector();
  // shapes.txt is left to parseShapesZip, so its size or content never rejects the feed.
  const files = unzipCapped(zip, maxUncompressedBytes, (name) => name !== 'shapes.txt');
  const rows = <F extends FileName, T = z.output<(typeof Schemas)[F]>>(
    name: F,
    map?: (row: z.output<(typeof Schemas)[F]>) => T,
  ): T[] => readRows(files, note, name, map);

  const agency = rows('agency.txt');
  for (const a of agency) {
    if (a.agency_timezone !== TRANSIT_TIMEZONE) {
      note(`agency.txt: timezone ${a.agency_timezone}, expected ${TRANSIT_TIMEZONE}`);
    }
  }

  const infoRows = rows('feed_info.txt');
  const infoRow = infoRows[0];
  if (infoRows.length !== 1 && files['feed_info.txt'] !== undefined)
    note('feed_info.txt: expected exactly one row');
  const info: FeedInfo | null = infoRow
    ? { version: infoRow.feed_version, start: infoRow.feed_start_date, end: infoRow.feed_end_date }
    : null;
  if (info && Temporal.PlainDate.compare(info.start, info.end) > 0)
    note('feed_info.txt: start date after end date');

  const routes: Route[] = rows('routes.txt').map((r) => ({
    routeId: r.route_id,
    shortName: r.route_short_name ?? '',
    longName: r.route_long_name ?? '',
    type: r.route_type,
    color: r.route_color ?? null,
  }));
  for (const r of routes)
    if (r.shortName === '' && r.longName === '') note(`routes.txt: route ${r.routeId} has no name`);

  const stops: Stop[] = rows('stops.txt').map((s) => ({
    stopId: s.stop_id,
    code: s.stop_code ?? null,
    name: s.stop_name,
    lat: s.stop_lat,
    lon: s.stop_lon,
    locationType: s.location_type ?? 0,
    parentStation: s.parent_station ?? null,
  }));

  const trips: Trip[] = rows('trips.txt').map((t) => {
    const d = t.direction_id ?? null;
    if (d !== null && d !== '0' && d !== '1')
      note(`trips.txt: trip ${t.trip_id} has direction_id "${d}"`);
    return {
      tripId: t.trip_id,
      routeId: t.route_id,
      serviceId: t.service_id,
      headsign: t.trip_headsign ?? null,
      directionId: d === '0' ? 0 : d === '1' ? 1 : null,
      blockId: t.block_id ?? null,
      shapeId: t.shape_id ?? null,
    };
  });

  // Each of the ~620k stop times shares its trip's and stop's ID string instead of holding its
  // own copy (measured: about 28 MB less retained per feed version; DECISIONS 2026-11-26).
  const tripIdOf = new Map(trips.map((t) => [t.tripId, t.tripId]));
  const stopIdOf = new Map(stops.map((s) => [s.stopId, s.stopId]));
  const stopTimes: StopTime[] = rows('stop_times.txt', (s) => ({
    tripId: tripIdOf.get(s.trip_id) ?? s.trip_id,
    stopSequence: s.stop_sequence,
    stopId: stopIdOf.get(s.stop_id) ?? s.stop_id,
    arrivalSecs: s.arrival_time,
    departureSecs: s.departure_time,
    pickupType: s.pickup_type ?? 0,
    dropOffType: s.drop_off_type ?? 0,
  }));

  const calendar: CalendarRule[] = rows('calendar.txt').map((c) => ({
    serviceId: c.service_id,
    days: [
      c.monday === 1,
      c.tuesday === 1,
      c.wednesday === 1,
      c.thursday === 1,
      c.friday === 1,
      c.saturday === 1,
      c.sunday === 1,
    ],
    start: c.start_date,
    end: c.end_date,
  }));
  const calendarDates: CalendarException[] = rows('calendar_dates.txt').map((c) => ({
    serviceId: c.service_id,
    date: c.date,
    type: c.exception_type === 1 ? 1 : 2,
  }));
  if (files['calendar.txt'] === undefined && files['calendar_dates.txt'] === undefined) {
    note('calendar.txt and calendar_dates.txt: both missing');
  }

  crossCheck({ routes, stops, trips, stopTimes, calendar, calendarDates }, note);

  if (problems.length > 0 || info === null) {
    throw new FeedValidationError(problems.length > 0 ? problems : ['feed_info.txt: no row']);
  }
  return { info, routes, stops, trips, stopTimes, calendar, calendarDates };
}

function duplicates(ids: Iterable<string>): string[] {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const id of ids) (seen.has(id) ? dup : seen).add(id);
  return [...dup];
}

/** References between files, uniqueness, and the order of each trip's stop times. */
function crossCheck(feed: Omit<StaticFeed, 'info'>, note: (p: string) => void): void {
  const routeIds = new Set(feed.routes.map((r) => r.routeId));
  const stopIds = new Set(feed.stops.map((s) => s.stopId));
  const serviceIds = new Set([
    ...feed.calendar.map((c) => c.serviceId),
    ...feed.calendarDates.map((c) => c.serviceId),
  ]);

  for (const d of duplicates(feed.routes.map((r) => r.routeId)))
    note(`routes.txt: duplicate route_id ${d}`);
  for (const d of duplicates(feed.stops.map((s) => s.stopId)))
    note(`stops.txt: duplicate stop_id ${d}`);
  for (const d of duplicates(feed.trips.map((t) => t.tripId)))
    note(`trips.txt: duplicate trip_id ${d}`);
  for (const d of duplicates(feed.calendar.map((c) => c.serviceId)))
    note(`calendar.txt: duplicate service_id ${d}`);

  for (const s of feed.stops) {
    if (s.parentStation !== null && !stopIds.has(s.parentStation)) {
      note(`stops.txt: stop ${s.stopId} has unknown parent_station ${s.parentStation}`);
    }
  }
  const tripIds = new Set<string>();
  for (const t of feed.trips) {
    tripIds.add(t.tripId);
    if (!routeIds.has(t.routeId))
      note(`trips.txt: trip ${t.tripId} has unknown route_id ${t.routeId}`);
    if (!serviceIds.has(t.serviceId))
      note(`trips.txt: trip ${t.tripId} has unknown service_id ${t.serviceId}`);
  }

  const byTrip = new Map<string, StopTime[]>();
  for (const st of feed.stopTimes) {
    if (!tripIds.has(st.tripId)) note(`stop_times.txt: unknown trip_id ${st.tripId}`);
    if (!stopIds.has(st.stopId))
      note(`stop_times.txt: trip ${st.tripId} has unknown stop_id ${st.stopId}`);
    if (st.departureSecs < st.arrivalSecs) {
      note(
        `stop_times.txt: trip ${st.tripId} seq ${String(st.stopSequence)} departs before it arrives`,
      );
    }
    const list = byTrip.get(st.tripId);
    if (list) list.push(st);
    else byTrip.set(st.tripId, [st]);
  }
  for (const t of feed.trips) {
    const list = byTrip.get(t.tripId);
    if (list === undefined || list.length < 2) {
      note(`stop_times.txt: trip ${t.tripId} has fewer than two stops`);
      continue;
    }
    list.sort((a, b) => a.stopSequence - b.stopSequence);
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1];
      const cur = list[i];
      if (prev === undefined || cur === undefined) continue;
      if (cur.stopSequence === prev.stopSequence) {
        note(`stop_times.txt: trip ${t.tripId} repeats stop_sequence ${String(cur.stopSequence)}`);
      } else if (cur.arrivalSecs < prev.departureSecs) {
        note(
          `stop_times.txt: trip ${t.tripId} goes back in time at seq ${String(cur.stopSequence)}`,
        );
      }
    }
  }
}
