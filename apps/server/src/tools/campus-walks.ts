// pnpm campus:walks --static <zip> --osm "<extract, date, md5>" [--valhalla http://localhost:8002]
// Regenerates data/campus/building-stop-walks.json (DECISIONS 2026-12-07): the walking time
// from each building in buildings.json to every boarding stop within 600 m in the given static
// feed, along OpenStreetMap streets and paths, from a Valhalla server running on this machine.
// Prints straight-line vs path minutes for each pair so a person can check big differences.
// Nothing here runs in production; the app and server only read the committed file.
//
// Run it again when buildings.json changes (H5), when a new feed moves or adds campus stops (the
// server logs "staleWalks"), or to pick up OSM fixes. Downloads stay outside the repo:
//
//   W=/tmp/valhalla-work; mkdir -p $W/osm $W/custom_files
//   curl -L -o $W/osm/ontario.osm.pbf \
//     https://download.geofabrik.de/north-america/canada/ontario/ontario-latest.osm.pbf
//   docker run --rm -v $W:/w debian:stable-slim sh -c 'apt-get update -qq &&
//     apt-get install -y -qq osmium-tool && osmium extract --strategy smart
//     -b -81.36,42.96,-81.18,43.06 /w/osm/ontario.osm.pbf -o /w/custom_files/london.osm.pbf'
//   docker run -d --name valhalla -p 8002:8002 -v $W/custom_files:/custom_files \
//     ghcr.io/valhalla/valhalla-scripted:latest     # builds tiles, then serves (a few minutes)
//   pnpm campus:walks --static <google_transit.zip> \
//     --osm "Geofabrik ontario-latest.osm.pbf <date> md5 <…>, clipped to -81.36,42.96,-81.18,43.06"
//   pnpm prettier --write data/campus/building-stop-walks.json

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadBuildings } from '@busward/campus';
import { BUILDING_STOP_RADIUS_M } from '@busward/campus/building-stops';
import { parseStopWalks } from '@busward/campus/stop-walks';
import { distanceM, walkMinutes, type LatLon } from '@busward/gtfs/geo';
import { parseStaticZip } from '@busward/gtfs/static';
import { z } from 'zod';
import { sha256 } from '../feeds/capture.ts';

/** 4.8 km/h = 80 m/min, the §4.5 walking speed (Valhalla's own default is 5.1 km/h). */
const WALKING_SPEED_KMH = 4.8;
const COSTING = 'pedestrian';

const { values } = parseArgs({
  options: {
    static: { type: 'string' },
    osm: { type: 'string' },
    valhalla: { type: 'string', default: 'http://localhost:8002' },
    out: {
      type: 'string',
      default: resolve(import.meta.dirname, '../../../../data/campus/building-stop-walks.json'),
    },
  },
});
if (values.static === undefined || values.osm === undefined) {
  console.error('usage: --static <zip> --osm "<extract description>" [--valhalla <url>]');
  process.exit(1);
}
const valhalla = values.valhalla;

const Status = z.object({ version: z.string() });
const Route = z.object({
  trip: z.object({ summary: z.object({ length: z.number(), time: z.number() }) }),
});

async function getJson(path: string, body?: unknown): Promise<unknown> {
  const res = await fetch(`${valhalla}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? null : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const json: unknown = await res.json();
  if (!res.ok) throw new Error(`valhalla ${path} ${String(res.status)}: ${JSON.stringify(json)}`);
  return json;
}

/** Path length (m) and time (s) on foot, or the reason Valhalla could not route it. */
async function walk(from: LatLon, to: LatLon): Promise<{ m: number; s: number } | string> {
  try {
    const r = Route.parse(
      await getJson('/route', {
        locations: [from, to],
        costing: COSTING,
        costing_options: { pedestrian: { walking_speed: WALKING_SPEED_KMH } },
        units: 'kilometers',
        directions_type: 'none',
      }),
    );
    return { m: Math.round(r.trip.summary.length * 1000), s: Math.round(r.trip.summary.time) };
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

const zip = new Uint8Array(readFileSync(values.static));
const feed = parseStaticZip(zip);
const boarding = feed.stops.filter((s) => s.locationType === 0);
const { version } = Status.parse(await getJson('/status'));
const buildingsFile = z
  .object({ campus_id: z.string(), checked_on: z.string() })
  .parse(
    JSON.parse(
      readFileSync(resolve(import.meta.dirname, '../../../../data/campus/buildings.json'), 'utf8'),
    ),
  );

const rows: string[] = [];
const failed: string[] = [];
const buildings = [];
for (const b of loadBuildings()) {
  const near = boarding
    .map((s) => ({ s, d: distanceM(b, s) }))
    .filter((x) => x.d <= BUILDING_STOP_RADIUS_M)
    .sort((x, y) => x.d - y.d || (x.s.stopId < y.s.stopId ? -1 : 1));
  const walks = [];
  for (const { s, d } of near) {
    const w = await walk(b, s);
    if (typeof w === 'string') {
      failed.push(`${b.code}|${s.stopId}: ${w}`);
      continue;
    }
    const minutes = Math.ceil(w.s / 60);
    walks.push({
      stop_id: s.stopId,
      stop_lat: s.lat,
      stop_lon: s.lon,
      distance_m: w.m,
      time_s: w.s,
      walk_minutes: minutes,
    });
    rows.push(
      [b.code, s.stopId, Math.round(d), walkMinutes(d), w.m, minutes, minutes - walkMinutes(d)]
        .map(String)
        .join('\t'),
    );
  }
  buildings.push({ code: b.code, lat: b.lat, lon: b.lon, walks });
}

const file = {
  note:
    'Generated by pnpm campus:walks (apps/server/src/tools/campus-walks.ts); do not edit by hand. ' +
    'Walking time from each building in buildings.json to every boarding stop within 600 m in the ' +
    'static feed below, along OpenStreetMap streets and paths, computed offline by Valhalla ' +
    '(pedestrian costing, 4.8 km/h = 80 m/min, no elevation). walk_minutes = time_s / 60 rounded ' +
    'up. The engine uses a walk only while the building and stop are within 10 m of the positions ' +
    'recorded here, else the straight-line estimate; building-stop-overrides.json still wins. A ' +
    'founder checked the building positions on 2026-12-25 without moving any; regenerate when one moves.',
  campus_id: buildingsFile.campus_id,
  attribution:
    'Contains information from OpenStreetMap (© OpenStreetMap contributors), made available ' +
    'under the Open Database License (ODbL) 1.0: https://www.openstreetmap.org/copyright. This ' +
    'file is a derivative database of OpenStreetMap and is itself licensed under the ODbL 1.0.',
  licence: 'ODbL-1.0',
  generated_on: Temporal.Now.plainDateISO('America/Toronto').toString(),
  source: {
    osm: values.osm,
    router: `Valhalla ${version}`,
    costing: COSTING,
    walking_speed_kmh: WALKING_SPEED_KMH,
    gtfs_feed_version: feed.info.version,
    gtfs_sha256: sha256(zip),
    buildings_checked_on: buildingsFile.checked_on,
    radius_m: BUILDING_STOP_RADIUS_M,
  },
  buildings,
};
parseStopWalks(file); // refuse to write anything the engine would reject
writeFileSync(values.out, `${JSON.stringify(file, null, 2)}\n`);

console.log(['building', 'stop', 'line_m', 'line_min', 'path_m', 'path_min', 'diff'].join('\t'));
for (const r of rows) console.log(r);
console.log(`${String(rows.length)} walks written to ${values.out}`);
if (failed.length > 0) {
  console.error(`${String(failed.length)} pairs not routed (they keep the estimate):`);
  for (const f of failed) console.error(`  ${f}`);
}
