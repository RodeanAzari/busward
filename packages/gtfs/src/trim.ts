// Cut real LTC captures down to a few routes for committed test fixtures
// (DECISIONS.md 2026-11-24). Every kept CSV line and protobuf entity is copied byte for byte.

import { strToU8, unzipSync, zipSync } from 'fflate';
import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import { column, parseCsv, type CsvFile } from './csv.ts';
import { filterEntities } from './rt-wire.ts';

const { FeedEntity } = GtfsRealtimeBindings.transit_realtime;

/** Small files kept whole: service calendars (incl. holiday exceptions) and feed metadata. */
const KEEP_WHOLE = new Set(['agency.txt', 'calendar.txt', 'calendar_dates.txt', 'feed_info.txt']);

/** Fixed zip timestamp so re-running the trim gives identical bytes. */
const ZIP_MTIME = new Date('2000-01-01T00:00:00Z');

function col(file: CsvFile, name: string, fileName: string): number {
  const i = column(file, name);
  if (i < 0) throw new Error(`${fileName}: missing column ${name}`);
  return i;
}

function decode(bytes: Uint8Array): string {
  // ignoreBOM: keep a leading BOM in the text so parseCsv can record and restore it.
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}

function filterCsv(file: CsvFile, keep: (fields: string[]) => boolean): Uint8Array {
  const kept = file.rows.filter((r) => keep(r.fields));
  return strToU8((file.bom ? '﻿' : '') + file.header.raw + kept.map((r) => r.raw).join(''));
}

/** Values of one column across rows that pass `where`. */
function values(file: CsvFile, idx: number, where: (fields: string[]) => boolean): Set<string> {
  const out = new Set<string>();
  for (const r of file.rows) if (where(r.fields)) out.add(r.fields[idx] ?? '');
  out.delete('');
  return out;
}

export interface StaticTrimResult {
  zip: Uint8Array;
  counts: Record<string, { kept: number; total: number }>;
}

/**
 * Keep only `routes` in a GTFS static zip: their trips, stop_times, stops (plus parent
 * stations), shapes and transfers between kept stops. Throws on an unknown file, a missing
 * column or a route the feed does not have, so a feed change cannot slip through unnoticed.
 */
export function trimStaticZip(zip: Uint8Array, routes: ReadonlySet<string>): StaticTrimResult {
  const files = unzipSync(zip);
  const known = new Set([
    ...KEEP_WHOLE,
    'routes.txt',
    'trips.txt',
    'stop_times.txt',
    'stops.txt',
    'shapes.txt',
    'transfers.txt',
  ]);
  for (const name of Object.keys(files)) {
    if (!known.has(name)) throw new Error(`static zip: no trim rule for ${name}`);
  }
  const csv = (name: string): CsvFile | null => {
    const bytes = files[name];
    return bytes === undefined ? null : parseCsv(decode(bytes));
  };
  const need = (name: string): CsvFile => {
    const f = csv(name);
    if (f === null) throw new Error(`static zip: ${name} is missing`);
    return f;
  };

  const out: Record<string, Uint8Array> = {};
  const counts: StaticTrimResult['counts'] = {};
  const put = (name: string, file: CsvFile, keep: (fields: string[]) => boolean) => {
    out[name] = filterCsv(file, keep);
    counts[name] = {
      kept: file.rows.filter((r) => keep(r.fields)).length,
      total: file.rows.length,
    };
  };

  const routeFile = need('routes.txt');
  const routeIdx = col(routeFile, 'route_id', 'routes.txt');
  const present = values(routeFile, routeIdx, () => true);
  const missing = [...routes].filter((r) => !present.has(r));
  if (missing.length > 0) throw new Error(`routes not in feed: ${missing.join(', ')}`);
  put('routes.txt', routeFile, (f) => routes.has(f[routeIdx] ?? ''));

  const trips = need('trips.txt');
  const tRoute = col(trips, 'route_id', 'trips.txt');
  const tTrip = col(trips, 'trip_id', 'trips.txt');
  const inRoute = (f: string[]) => routes.has(f[tRoute] ?? '');
  const tripIds = values(trips, tTrip, inRoute);
  const tShape = column(trips, 'shape_id');
  const shapeIds = tShape < 0 ? new Set<string>() : values(trips, tShape, inRoute);
  put('trips.txt', trips, inRoute);

  const stopTimes = need('stop_times.txt');
  const stTrip = col(stopTimes, 'trip_id', 'stop_times.txt');
  const stStop = col(stopTimes, 'stop_id', 'stop_times.txt');
  const servesTrip = (f: string[]) => tripIds.has(f[stTrip] ?? '');
  const stopIds = values(stopTimes, stStop, servesTrip);
  put('stop_times.txt', stopTimes, servesTrip);

  const stops = need('stops.txt');
  const sId = col(stops, 'stop_id', 'stops.txt');
  const sParent = column(stops, 'parent_station');
  if (sParent >= 0) {
    for (const p of values(stops, sParent, (f) => stopIds.has(f[sId] ?? ''))) stopIds.add(p);
  }
  put('stops.txt', stops, (f) => stopIds.has(f[sId] ?? ''));

  const shapes = csv('shapes.txt');
  if (shapes !== null) {
    const shId = col(shapes, 'shape_id', 'shapes.txt');
    put('shapes.txt', shapes, (f) => shapeIds.has(f[shId] ?? ''));
  }

  const transfers = csv('transfers.txt');
  if (transfers !== null) {
    const from = col(transfers, 'from_stop_id', 'transfers.txt');
    const to = col(transfers, 'to_stop_id', 'transfers.txt');
    put('transfers.txt', transfers, (f) => stopIds.has(f[from] ?? '') && stopIds.has(f[to] ?? ''));
  }

  for (const name of KEEP_WHOLE) {
    const bytes = files[name];
    if (bytes === undefined) continue;
    out[name] = bytes;
    const rows = need(name).rows.length;
    counts[name] = { kept: rows, total: rows };
  }

  const zipped = zipSync(
    Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b))),
    { level: 9, mtime: ZIP_MTIME },
  );
  return { zip: zipped, counts };
}

/** Route IDs an RT entity refers to: its trip's route, or an alert's informed routes. */
export function entityRoutes(entity: Uint8Array): string[] {
  const e = FeedEntity.decode(entity);
  const trip = e.tripUpdate?.trip ?? e.vehicle?.trip;
  const out: string[] = [];
  if (trip?.routeId) out.push(trip.routeId);
  for (const ie of e.alert?.informedEntity ?? []) {
    if (ie.routeId) out.push(ie.routeId);
    if (ie.trip?.routeId) out.push(ie.trip.routeId);
  }
  return out;
}

/** Keep only the entities of a real-time feed that refer to one of `routes`. */
export function trimRealtime(
  feed: Uint8Array,
  routes: ReadonlySet<string>,
): { bytes: Uint8Array; kept: number; total: number } {
  return filterEntities(feed, (entity) => entityRoutes(entity).some((r) => routes.has(r)));
}
