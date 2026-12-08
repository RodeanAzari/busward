import { describe, expect, it } from 'vitest';
import { buildMapStyle, mapUrls } from './style';

// The map may only talk to our own server (CLAUDE.md §9: no third party gets user data; the
// founders chose self-hosted tiles, DECISIONS 2026-12-07), and must credit OpenStreetMap (ODbL).

const API = 'https://bustle-api.fly.dev';

/** Every string in the style that looks like a URL. */
function urlsIn(value: unknown): string[] {
  if (typeof value === 'string') return /^[a-z]+:\/\//.test(value) ? [value] : [];
  if (Array.isArray(value)) return value.flatMap(urlsIn);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(urlsIn);
  return [];
}

describe('mapUrls', () => {
  it('points the tiles and fonts at our own API', () => {
    expect(mapUrls(API)).toEqual({
      tiles: 'pmtiles://https://bustle-api.fly.dev/v1/map/london.pmtiles',
      glyphs: 'https://bustle-api.fly.dev/v1/map/fonts/{fontstack}/{range}.pbf',
    });
  });

  it('drops a trailing slash', () => {
    expect(mapUrls(`${API}/`).tiles).toBe(
      'pmtiles://https://bustle-api.fly.dev/v1/map/london.pmtiles',
    );
  });

  it('refuses plain HTTP and non-URLs (CLAUDE.md §10.2)', () => {
    expect(() => mapUrls('http://bustle-api.fly.dev')).toThrow();
    expect(() => mapUrls('bustle-api.fly.dev')).toThrow();
  });
});

describe('buildMapStyle', () => {
  const style = buildMapStyle(API);

  it('asks nothing of any host but ours: no sprite, no other URL', () => {
    expect(style.sprite).toBeUndefined();
    const urls = urlsIn(style);
    expect(urls.length).toBe(2);
    for (const url of urls)
      expect(url.replace(/^pmtiles:\/\//, '')).toMatch(
        /^https:\/\/bustle-api\.fly\.dev\/v1\/map\//,
      );
  });

  it('credits OpenStreetMap contributors on the tile source', () => {
    expect(style.sources.osm).toMatchObject({ attribution: '© OpenStreetMap contributors' });
  });

  it('every layer reads a source and layer that exist in the Protomaps tiles', () => {
    const tileLayers = new Set([
      'earth',
      'landuse',
      'water',
      'roads',
      'buildings',
      'places',
      'pois',
      'boundaries',
      'landcover',
    ]);
    const ids = new Set<string>();
    for (const layer of style.layers) {
      expect(ids.has(layer.id), layer.id).toBe(false);
      ids.add(layer.id);
      if (layer.type === 'background') continue;
      expect(layer.source, layer.id).toBe('osm');
      expect(tileLayers.has(layer['source-layer'] ?? ''), layer.id).toBe(true);
    }
  });

  it('names only the font stacks the server serves', () => {
    const fonts = style.layers.flatMap((l) =>
      l.type === 'symbol' ? ((l.layout?.['text-font'] as string[] | undefined) ?? []) : [],
    );
    expect(fonts.length).toBeGreaterThan(0);
    for (const f of fonts) expect(['Noto Sans Regular', 'Noto Sans Medium']).toContain(f);
  });
});
