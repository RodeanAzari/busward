import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { systemClock } from '@busward/shared';
import { buildApp } from '../app.ts';
import { MAX_RESPONSE_BYTES, isGlyphRange, parseRange } from './map.ts';
import { LIMITS } from './rate-limit.ts';

// Expected answers follow RFC 9110 §14 (Range, Content-Range, 206, 416), which is what
// MapLibre's PMTiles reader relies on.

describe('parseRange', () => {
  const size = 1000;
  it('reads a closed range', () => {
    expect(parseRange('bytes=0-99', size)).toEqual({ start: 0, end: 99 });
    expect(parseRange('bytes=10-10', size)).toEqual({ start: 10, end: 10 });
  });
  it('reads an open range to the end', () => {
    expect(parseRange('bytes=900-', size)).toEqual({ start: 900, end: 999 });
  });
  it('clips an end past the file to the last byte', () => {
    expect(parseRange('bytes=990-5000', size)).toEqual({ start: 990, end: 999 });
    expect(parseRange('bytes=999-999', size)).toEqual({ start: 999, end: 999 });
  });
  it('reads a suffix range as the last N bytes, the whole file if N is larger', () => {
    expect(parseRange('bytes=-100', size)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=-5000', size)).toEqual({ start: 0, end: 999 });
  });
  it('is unsatisfiable when the range starts at or past the end', () => {
    expect(parseRange('bytes=1000-', size)).toBe('unsatisfiable');
    expect(parseRange('bytes=1000-1001', size)).toBe('unsatisfiable');
    expect(parseRange('bytes=-0', size)).toBe('unsatisfiable');
    expect(parseRange('bytes=0-0', 0)).toBe('unsatisfiable');
  });
  it('ignores what it cannot read (the whole file is sent)', () => {
    expect(parseRange(undefined, size)).toBeNull();
    expect(parseRange('bytes=-', size)).toBeNull();
    expect(parseRange('bytes=50-10', size)).toBeNull();
    expect(parseRange('items=0-10', size)).toBeNull();
    expect(parseRange('bytes=0-10,20-30', size)).toBeNull();
    expect(parseRange('bytes=a-b', size)).toBeNull();
    expect(parseRange('bytes=1.5-3', size)).toBeNull();
  });
});

describe('isGlyphRange', () => {
  it('accepts 256-character blocks', () => {
    expect(isGlyphRange('0-255.pbf')).toBe(true);
    expect(isGlyphRange('8192-8447.pbf')).toBe(true);
    expect(isGlyphRange('65280-65535.pbf')).toBe(true);
  });
  it('refuses anything else, including path tricks', () => {
    for (const bad of [
      '1-256.pbf',
      '0-254.pbf',
      '0-511.pbf',
      '65536-65791.pbf',
      '0-255.pbf.gz',
      '../0-255.pbf',
      '0-255',
      '',
    ]) {
      expect(isGlyphRange(bad), bad).toBe(false);
    }
  });
});

const BYTES = Buffer.from(Array.from({ length: 300 }, (_, i) => i % 256));
const GLYPHS = Buffer.from('glyphs');

function mapDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'busward-map-'));
  writeFileSync(join(dir, 'london.pmtiles'), BYTES);
  mkdirSync(join(dir, 'fonts', 'Noto Sans Regular'), { recursive: true });
  writeFileSync(join(dir, 'fonts', 'Noto Sans Regular', '0-255.pbf'), GLYPHS);
  // A file outside the allowed names, which no request may reach.
  writeFileSync(join(dir, 'secret.txt'), 'nope');
  return dir;
}

/** The whole app, so errors take the API's shape; these routes never touch the pool. */
async function app(dir: string | null = mapDir()) {
  const a = buildApp({
    pool: new pg.Pool(),
    clock: systemClock,
    timetables: { forDate: () => Promise.reject(new Error('must not be called')) },
    currentTripUpdates: () => null,
    currentVehiclePositions: () => null,
    currentAlerts: () => null,
    checkDatabase: () => Promise.resolve(true),
    staticFeedVersion: () => Promise.resolve(null),
    realtimeFeedAgeSeconds: () => null,
    feedHealth: () => Promise.reject(new Error('feed health is not used here')),
    ...(dir === null ? {} : { mapDataDir: dir }),
  });
  await a.ready();
  return a;
}

const TILES = '/v1/map/london.pmtiles';

describe('GET /v1/map/london.pmtiles', () => {
  it('serves a byte range with 206 and Content-Range', async () => {
    const res = await (await app()).inject({ url: TILES, headers: { range: 'bytes=10-19' } });
    expect(res.statusCode).toBe(206);
    expect(res.headers['content-range']).toBe('bytes 10-19/300');
    expect(res.headers['content-length']).toBe('10');
    expect(res.headers['accept-ranges']).toBe('bytes');
    expect(res.headers['content-type']).toBe('application/vnd.pmtiles');
    expect(res.rawPayload).toEqual(BYTES.subarray(10, 20));
  });

  it('serves the last bytes for a suffix range', async () => {
    const res = await (await app()).inject({ url: TILES, headers: { range: 'bytes=-5' } });
    expect(res.statusCode).toBe(206);
    expect(res.headers['content-range']).toBe('bytes 295-299/300');
    expect(res.rawPayload).toEqual(BYTES.subarray(295));
  });

  it('serves a small file whole without a Range header', async () => {
    const res = await (await app()).inject({ url: TILES });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-length']).toBe('300');
    expect(res.headers['cache-control']).toBe('public, max-age=86400');
    expect(res.rawPayload).toEqual(BYTES);
  });

  it('answers 416 with the size for a range past the end', async () => {
    const res = await (await app()).inject({ url: TILES, headers: { range: 'bytes=300-400' } });
    expect(res.statusCode).toBe(416);
    expect(res.headers['content-range']).toBe('bytes */300');
    expect(res.json()).toEqual({
      error: { code: 'range_not_satisfiable', message: 'Range not satisfiable' },
    });
  });

  it('ignores the Range when If-Range names an older version', async () => {
    const a = await app();
    const etag = (await a.inject({ url: TILES })).headers.etag;
    expect(typeof etag).toBe('string');
    const same = await a.inject({
      url: TILES,
      headers: { range: 'bytes=0-9', 'if-range': String(etag) },
    });
    expect(same.statusCode).toBe(206);
    const old = await a.inject({
      url: TILES,
      headers: { range: 'bytes=0-9', 'if-range': '"old"' },
    });
    expect(old.statusCode).toBe(200);
    expect(old.rawPayload).toEqual(BYTES);
  });

  it('never sends more than the cap at once, however it is asked (F7)', async () => {
    const dir = mapDir();
    const size = MAX_RESPONSE_BYTES * 2;
    writeFileSync(join(dir, 'london.pmtiles'), Buffer.alloc(size, 7));
    const a = await app(dir);
    const get = (headers: Record<string, string>) => a.inject({ url: TILES, headers });
    const last = String(MAX_RESPONSE_BYTES - 1);
    const most = await get({ range: `bytes=0-${last}` });
    expect(most.statusCode).toBe(206);
    expect(most.rawPayload.length).toBe(MAX_RESPONSE_BYTES);
    for (const headers of [
      {},
      { range: 'bytes=0-' },
      { range: `bytes=0-${String(MAX_RESPONSE_BYTES)}` },
      { range: `bytes=-${String(MAX_RESPONSE_BYTES + 1)}` },
      { range: 'bytes=0-9,20-29' }, // several ranges: Range is ignored, so the whole file
      { range: 'bytes=0-9', 'if-range': '"old"' },
    ]) {
      const res = await get(headers);
      expect(res.statusCode, JSON.stringify(headers)).toBe(416);
      expect(res.json()).toMatchObject({ error: { code: 'range_too_large' } });
      expect(res.headers['content-range']).toBe(`bytes */${String(size)}`);
    }
  });

  it('answers HEAD with the size and no body', async () => {
    const res = await (await app()).inject({ method: 'HEAD', url: TILES });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-length']).toBe('300');
    expect(res.payload).toBe('');
  });

  it('answers 404 map_unavailable when the server has no map files', async () => {
    for (const dir of [null, mkdtempSync(join(tmpdir(), 'busward-empty-'))]) {
      const res = await (await app(dir)).inject({ url: TILES, headers: { range: 'bytes=0-9' } });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({
        error: { code: 'map_unavailable', message: 'Map data is not available' },
      });
    }
  });
});

describe('GET /v1/map/fonts/:stack/:range', () => {
  it('serves a glyph block of an allowed font', async () => {
    const res = await (
      await app()
    ).inject({ url: '/v1/map/fonts/Noto%20Sans%20Regular/0-255.pbf' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/x-protobuf');
    expect(res.rawPayload).toEqual(GLYPHS);
  });

  it('answers 404 for a block that was not downloaded', async () => {
    const res = await (
      await app()
    ).inject({
      url: '/v1/map/fonts/Noto%20Sans%20Regular/65280-65535.pbf',
    });
    expect(res.statusCode).toBe(404);
  });

  it('never reaches a file outside the font folders', async () => {
    const a = await app();
    for (const url of [
      '/v1/map/fonts/Other/0-255.pbf',
      '/v1/map/fonts/..%2F..%2F/secret.txt',
      '/v1/map/fonts/Noto%20Sans%20Regular/..%2F..%2Fsecret.txt',
      '/v1/map/fonts/..%2F/0-255.pbf',
      '/v1/map/secret.txt',
    ]) {
      const res = await a.inject({ url });
      expect(res.statusCode, url).toBe(404);
      expect(res.payload, url).not.toContain('nope');
    }
  });
});

describe('map routes in the app', () => {
  const FONT = '/v1/map/fonts/Noto%20Sans%20Regular/0-255.pbf';
  // A map route that answers 404 without reading a file: cheap enough to send thousands.
  const CHEAP = '/v1/map/fonts/Other/0-255.pbf';
  const from = (ip: string) => ({ remoteAddress: ip });
  const hammer = async (a: FastifyInstance, url: string, ip: string, max: number) => {
    let last = 0;
    for (let i = 0; i <= max && last !== 429; i++) {
      last = (await a.inject({ url, ...from(ip) })).statusCode;
    }
    return last;
  };

  it('need no device secret and have their own per-IP limit, larger than the general one', async () => {
    const a = await app();
    // Well past the general 600/min from one address: still answered, never 429.
    for (let i = 0; i < LIMITS.ip.max + 50; i++) {
      const res = await a.inject({ url: CHEAP, ...from('10.9.0.1') });
      if (res.statusCode !== 404)
        throw new Error(`request ${String(i)}: ${String(res.statusCode)}`);
    }
    expect(
      (await a.inject({ url: TILES, headers: { range: 'bytes=0-0' }, ...from('10.9.0.1') }))
        .statusCode,
    ).toBe(206);
    // ...and the general budget of that address is untouched.
    expect((await a.inject({ url: '/v1/health', ...from('10.9.0.1') })).statusCode).toBe(200);
    // The map limit itself still holds, per address.
    expect(await hammer(a, CHEAP, '10.9.0.1', LIMITS.map.max)).toBe(429);
    expect((await a.inject({ url: FONT, ...from('10.9.0.1') })).statusCode).toBe(429);
    expect((await a.inject({ url: FONT, ...from('10.9.0.2') })).statusCode).toBe(200);
  }, 30_000);

  it('a used-up general budget does not block the map, and the map budget opens no other route', async () => {
    const a = await app();
    expect(await hammer(a, '/v1/health', '10.9.1.1', LIMITS.ip.max)).toBe(429);
    expect((await a.inject({ url: FONT, ...from('10.9.1.1') })).statusCode).toBe(200);
    // Paths under /v1/map/ that match no map route use the general budget.
    expect((await a.inject({ url: '/v1/map/other', ...from('10.9.1.1') })).statusCode).toBe(429);
    expect((await a.inject({ url: '/v1/map/../health', ...from('10.9.1.1') })).statusCode).toBe(
      429,
    );
  }, 30_000);
});
