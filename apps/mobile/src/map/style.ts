import type { FilterSpecification, StyleSpecification } from '@maplibre/maplibre-react-native';
import { strings } from '../strings';
import { lightColours as c, mapColours as m } from '../theme/tokens';

// The Map tab's map style (P2-8; DECISIONS 2026-12-07 "Map"). Hand-written for the Protomaps
// basemap schema (v4 layers: earth, landuse, water, roads, buildings, places) so the map is
// light and quiet and the student's bus and stops stand out. No sprite (no icon images), so
// nothing but our own server is ever asked for anything: tiles and fonts both come from
// GET /v1/map/... (apps/server/src/api/map.ts).

/** Font stacks the server has (apps/server/src/api/map.ts FONT_STACKS). */
const REGULAR = ['Noto Sans Regular'];
const MEDIUM = ['Noto Sans Medium'];

/** The URLs the style points at, from the API base (https only, no trailing slash). */
export function mapUrls(apiBaseUrl: string): { tiles: string; glyphs: string } {
  const url = new URL(apiBaseUrl);
  if (url.protocol !== 'https:') throw new Error('map URLs must use https');
  const base = url.toString().replace(/\/$/, '');
  return {
    // MapLibre Native reads a PMTiles archive over HTTP Range requests from this scheme.
    tiles: `pmtiles://${base}/v1/map/london.pmtiles`,
    glyphs: `${base}/v1/map/fonts/{fontstack}/{range}.pbf`,
  };
}

type Layer = StyleSpecification['layers'][number];
type LinePaint = NonNullable<Extract<Layer, { type: 'line' }>['paint']>;
type SymbolLayout = NonNullable<Extract<Layer, { type: 'symbol' }>['layout']>;

const name: NonNullable<SymbolLayout['text-field']> = [
  'coalesce',
  ['get', 'name:en'],
  ['get', 'name'],
];
const halo = { 'text-halo-color': m.road, 'text-halo-width': 1.5 };

/** Road line widths by zoom (street-level legibility at campus zoom 15–17). */
function roadWidth(base: number): NonNullable<LinePaint['line-width']> {
  return [
    'interpolate',
    ['exponential', 1.6],
    ['zoom'],
    12,
    base * 0.5,
    15,
    base * 2,
    18,
    base * 8,
  ];
}

export function buildMapStyle(apiBaseUrl: string): StyleSpecification {
  const urls = mapUrls(apiBaseUrl);
  const kind = (...kinds: string[]): FilterSpecification => [
    'in',
    ['get', 'kind'],
    ['literal', kinds],
  ];
  return {
    version: 8,
    name: 'Busward',
    glyphs: urls.glyphs,
    sources: {
      osm: {
        type: 'vector',
        url: urls.tiles,
        // ODbL credit; also drawn over the map (MapScreen), as the library's button is off.
        attribution: strings.map.attribution,
      },
    },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': m.land } },
      {
        id: 'park',
        type: 'fill',
        source: 'osm',
        'source-layer': 'landuse',
        filter: kind(
          'park',
          'grass',
          'forest',
          'wood',
          'nature_reserve',
          'golf_course',
          'cemetery',
          'garden',
          'playground',
          'pitch',
        ),
        paint: { 'fill-color': m.park },
      },
      {
        id: 'campus',
        type: 'fill',
        source: 'osm',
        'source-layer': 'landuse',
        filter: kind('university', 'college', 'school'),
        paint: { 'fill-color': m.campus },
      },
      {
        id: 'water',
        type: 'fill',
        source: 'osm',
        'source-layer': 'water',
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'fill-color': m.water },
      },
      {
        id: 'waterway',
        type: 'line',
        source: 'osm',
        'source-layer': 'water',
        filter: ['==', ['geometry-type'], 'LineString'],
        paint: { 'line-color': m.water, 'line-width': 2 },
      },
      {
        id: 'buildings',
        type: 'fill',
        source: 'osm',
        'source-layer': 'buildings',
        minzoom: 14,
        paint: { 'fill-color': c.border },
      },
      {
        id: 'paths',
        type: 'line',
        source: 'osm',
        'source-layer': 'roads',
        minzoom: 15,
        filter: kind('path'),
        paint: { 'line-color': m.road, 'line-width': 1.5, 'line-dasharray': [2, 1] },
      },
      {
        id: 'minor-roads',
        type: 'line',
        source: 'osm',
        'source-layer': 'roads',
        filter: kind('minor_road', 'other'),
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': m.road, 'line-width': roadWidth(1.5) },
      },
      {
        id: 'major-roads',
        type: 'line',
        source: 'osm',
        'source-layer': 'roads',
        filter: kind('major_road', 'medium_road', 'highway'),
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': m.road, 'line-width': roadWidth(2.5) },
      },
      {
        id: 'road-labels',
        type: 'symbol',
        source: 'osm',
        'source-layer': 'roads',
        minzoom: 14,
        filter: kind('major_road', 'medium_road', 'minor_road', 'highway'),
        layout: {
          'symbol-placement': 'line',
          'text-field': name,
          'text-font': REGULAR,
          'text-size': 12,
        },
        paint: { 'text-color': c.muted, ...halo },
      },
      {
        id: 'place-labels',
        type: 'symbol',
        source: 'osm',
        'source-layer': 'places',
        filter: kind('neighbourhood', 'locality', 'macrohood'),
        layout: { 'text-field': name, 'text-font': MEDIUM, 'text-size': 13 },
        paint: { 'text-color': c.ink, ...halo },
      },
    ],
  };
}
