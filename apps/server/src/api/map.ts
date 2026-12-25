// Map tiles and label fonts for the Map tab (P2-8; DECISIONS 2026-12-07 "Map"). The files are
// made by `pnpm map:tiles` and served from our own server, so no map provider sees the phone.
// MapLibre reads the PMTiles archive with HTTP Range requests (`pmtiles://` source).

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { ApiError } from './errors.ts';

export const TILES_FILE = 'london.pmtiles';
/** Font stacks the app's map style names (apps/mobile/src/map/style.ts). */
export const FONT_STACKS = ['Noto Sans Regular', 'Noto Sans Medium'] as const;

export type ByteRange = { start: number; end: number };

/**
 * Read a Range header (RFC 9110 §14) for a file of `size` bytes. Returns:
 * - `null` to send the whole file: no header, another unit, bad syntax or several ranges
 *   (the RFC lets a server ignore Range; MapLibre only ever asks for one);
 * - `'unsatisfiable'` for a valid range that starts past the end (or an empty suffix);
 * - the inclusive byte range otherwise, with the end clipped to the file.
 */
export function parseRange(
  header: string | undefined,
  size: number,
): ByteRange | 'unsatisfiable' | null {
  if (header === undefined) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null) return null;
  const [, first = '', last = ''] = match;
  if (first === '' && last === '') return null;
  if (first === '') {
    // Suffix: the last N bytes.
    const n = Number(last);
    if (n === 0 || size === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(first);
  if (last !== '' && Number(last) < start) return null; // invalid syntax per the RFC: ignore
  if (start >= size) return 'unsatisfiable';
  return { start, end: last === '' ? size - 1 : Math.min(Number(last), size - 1) };
}

/** A font file name MapLibre asks for: one 256-character block, e.g. "0-255.pbf". */
export function isGlyphRange(name: string): boolean {
  const match = /^(\d{1,5})-(\d{1,5})\.pbf$/.exec(name);
  if (match === null) return false;
  const start = Number(match[1]);
  const end = Number(match[2]);
  return start % 256 === 0 && end === start + 255 && end <= 65535;
}

const DAY_SECONDS = 86_400;

/**
 * The most one answer sends, so the per-IP request limit also bounds bandwidth (security review
 * F7). MapLibre asks for one tile or directory at a time, always with a closed Range (Android and
 * iOS sources read 2026-12-25). Largest in the 20261206 build: a tile of 125 kB, a font block of
 * 138 kB. If a new build has a bigger one, that request answers 416 and the tile stays blank.
 */
export const MAX_RESPONSE_BYTES = 256 * 1024;

async function sendFile(
  reply: FastifyReply,
  path: string,
  contentType: string,
  maxAgeSeconds: number,
  rangeHeader: string | undefined,
  ifRange: string | undefined,
): Promise<FastifyReply> {
  let info;
  try {
    info = await stat(path);
  } catch {
    throw new ApiError(404, 'map_unavailable', 'Map data is not available');
  }
  if (!info.isFile()) throw new ApiError(404, 'map_unavailable', 'Map data is not available');
  const size = info.size;
  const etag = `"${size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
  void reply
    .header('accept-ranges', 'bytes')
    .header('etag', etag)
    .header('cache-control', `public, max-age=${String(maxAgeSeconds)}`);

  // A Range for a different version of the file (If-Range mismatch) gets the whole new file.
  const range = ifRange !== undefined && ifRange !== etag ? null : parseRange(rangeHeader, size);
  if (range === 'unsatisfiable') {
    void reply.header('content-range', `bytes */${String(size)}`);
    throw new ApiError(416, 'range_not_satisfiable', 'Range not satisfiable');
  }
  if ((range === null ? size : range.end - range.start + 1) > MAX_RESPONSE_BYTES) {
    void reply.header('content-range', `bytes */${String(size)}`);
    throw new ApiError(
      416,
      'range_too_large',
      `Ask for at most ${String(MAX_RESPONSE_BYTES)} bytes at a time with a Range header`,
    );
  }
  void reply.type(contentType);
  if (range === null) {
    void reply.header('content-length', String(size));
    return reply.send(createReadStream(path));
  }
  void reply
    .code(206)
    .header('content-range', `bytes ${String(range.start)}-${String(range.end)}/${String(size)}`)
    .header('content-length', String(range.end - range.start + 1));
  return reply.send(createReadStream(path, { start: range.start, end: range.end }));
}

const header = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

/**
 * GET (and HEAD) /v1/map/london.pmtiles and /v1/map/fonts/:stack/:range. Public: the files are
 * OpenStreetMap data and open fonts, hold nothing about any user, and MapLibre fetches them
 * natively without our device secret. The per-IP rate limit on every request still applies.
 * `dataDir` unset (no map files on this server) answers 404 map_unavailable.
 */
export function mapRoutes(app: FastifyInstance, dataDir: string | undefined): void {
  const dir = (): string => {
    if (dataDir === undefined)
      throw new ApiError(404, 'map_unavailable', 'Map data is not available');
    return dataDir;
  };

  app.get(`/v1/map/${TILES_FILE}`, async (request, reply) =>
    sendFile(
      reply,
      join(dir(), TILES_FILE),
      'application/vnd.pmtiles',
      DAY_SECONDS,
      header(request.headers.range),
      header(request.headers['if-range']),
    ),
  );

  app.get<{ Params: { stack: string; range: string } }>(
    '/v1/map/fonts/:stack/:range',
    async (request, reply) => {
      const { stack, range } = request.params;
      if (!(FONT_STACKS as readonly string[]).includes(stack) || !isGlyphRange(range)) {
        throw new ApiError(404, 'not_found', 'Not found');
      }
      // A missing block (a script we did not download) is a plain 404; MapLibre skips it.
      return sendFile(
        reply,
        join(dir(), 'fonts', stack, range),
        'application/x-protobuf',
        7 * DAY_SECONDS,
        undefined,
        undefined,
      );
    },
  );
}
