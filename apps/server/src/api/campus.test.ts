import { readFileSync } from 'node:fs';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { CampusResponse } from '@busward/shared';
import { campusRoutes } from './campus.ts';

// The handler alone; device auth and the authorisation matrix are in authz-matrix.test.ts.
// Expected values are read from the data files by hand, not from the loaders.
const raw = (name: string) =>
  JSON.parse(readFileSync(new URL(`../../../../data/campus/${name}`, import.meta.url), 'utf8')) as {
    campus_id: string;
  };

async function app() {
  const a = Fastify();
  campusRoutes(a);
  await a.ready();
  return a;
}

describe('GET /v1/campus/:id', () => {
  it('serves the buildings and the academic calendar', async () => {
    const res = await (await app()).inject({ url: '/v1/campus/western' });
    expect(res.statusCode).toBe(200);
    const body = CampusResponse.parse(res.json());
    expect(body.campus_id).toBe('western');
    expect(body.buildings).toHaveLength(41);
    expect(body.buildings.find((b) => b.code === 'NSC')).toEqual({
      code: 'NSC',
      name: 'Natural Sciences Centre',
      lat: 43.01052,
      lon: -81.273165,
      aliases: ['Natural Sciences Centre', 'Natural Sciences Building'],
    });
    // Only the five fields: no source notes or verified flags.
    expect(Object.keys(body.buildings[0] ?? {}).sort()).toEqual([
      'aliases',
      'code',
      'lat',
      'lon',
      'name',
    ]);
    const year = body.calendar.academic_years[0];
    expect(year?.id).toBe('2026-27');
    expect(year?.terms[0]).toEqual({
      id: 'fall-2026',
      kind: 'fall',
      name: 'Fall 2026',
      classes: { start: '2026-09-09', end: '2026-12-09' },
      reading_week: { start: '2026-10-10', end: '2026-10-18' },
    });
    expect(year?.terms[2]?.reading_week).toBeNull();
    expect(year?.no_class_days[0]).toEqual({
      start: '2026-09-07',
      end: '2026-09-07',
      name: 'Labour Day',
    });
    expect(body.calendar.checked_on).toBe('2026-12-03');
  });

  it('is cacheable: an ETag, and 304 when the app already has it', async () => {
    const a = await app();
    const first = await a.inject({ url: '/v1/campus/western' });
    const etag = first.headers.etag;
    expect(etag).toMatch(/^"campus-[0-9a-f]{16}"$/);
    expect(first.headers['cache-control']).toBe('private, max-age=86400');
    const again = await a.inject({
      url: '/v1/campus/western',
      headers: { 'if-none-match': String(etag) },
    });
    expect(again.statusCode).toBe(304);
    expect(again.body).toBe('');
    const stale = await a.inject({
      url: '/v1/campus/western',
      headers: { 'if-none-match': '"campus-0000000000000000"' },
    });
    expect(stale.statusCode).toBe(200);
  });

  it('404s for any other campus id, including the old stand-in one', async () => {
    const a = await app();
    for (const id of ['western-main', 'WESTERN', 'fanshawe']) {
      expect((await a.inject({ url: `/v1/campus/${id}` })).statusCode, id).toBe(404);
    }
  });

  it('every campus data file names the same campus', () => {
    for (const f of [
      'buildings.json',
      'academic-calendar.json',
      'stand-in-stops.json',
      'building-stop-overrides.json',
    ]) {
      expect(raw(f).campus_id, f).toBe('western');
    }
  });
});
