import { readFileSync } from 'node:fs';
import { parseAcademicCalendar } from '@busward/campus/calendar';
import { describe, expect, it } from 'vitest';
import { campusResponse } from '../../../server/src/api/campus';
import { academicCalendar } from '../campus/calendar';
import { getAcademicCalendar, newerCalendar } from './campus';
import { createApiClient } from './client';
import { memorySecretStore } from './secret-store';
import { BASE, fakeServer, json, type Call } from './testing';

// The server's own response builder makes the answers, so the two sides cannot drift apart.
const answer = campusResponse([], academicCalendar);

function setup(routes: (call: Call) => Response) {
  const server = fakeServer(routes);
  const client = createApiClient({
    baseUrl: BASE,
    fetch: server.fetch,
    secretStore: memorySecretStore(),
    device: { platform: 'ios', app_version: '0.1.0' },
  });
  const sent = () => server.calls.filter((c) => c.path !== '/v1/devices');
  return { client, sent };
}

describe('getAcademicCalendar (GET /v1/campus/:id, §7.2)', () => {
  it('reads back exactly the calendar the server was given', async () => {
    const { client, sent } = setup(() => json(200, answer));
    expect(await getAcademicCalendar(client, 'western')).toEqual(academicCalendar);
    expect(sent().map((c) => [c.method, c.path])).toEqual([['GET', '/v1/campus/western']]);
  });

  it('refuses a calendar whose dates make no sense, as the bundled file’s check does', async () => {
    const bad = structuredClone(answer);
    const term = bad.calendar.academic_years[0]?.terms[1];
    if (term === undefined) throw new Error('no second term');
    term.classes.end = '2026-12-31'; // ends before it starts
    const { client } = setup(() => json(200, bad));
    await expect(getAcademicCalendar(client, 'western')).rejects.toThrow(/ends before it starts/);
  });

  it('fails on an error answer, so the caller keeps the bundled calendar', async () => {
    const { client } = setup(() =>
      json(404, { error: { code: 'not_found', message: 'No such campus' } }),
    );
    await expect(getAcademicCalendar(client, 'western')).rejects.toMatchObject({ status: 404 });
  });
});

describe('newerCalendar', () => {
  const file = JSON.parse(
    readFileSync(
      new URL('../../../../data/campus/academic-calendar.json', import.meta.url),
      'utf8',
    ),
  ) as Record<string, unknown>;
  const checkedOn = (date: string) => parseAcademicCalendar({ ...file, checked_on: date });
  const bundled = checkedOn('2027-06-01');

  it('is the bundled one offline and until the server has answered', () => {
    expect(newerCalendar(bundled, undefined)).toBe(bundled);
  });

  it('is the server’s when checked as recently or later', () => {
    const same = checkedOn('2027-06-01');
    const later = checkedOn('2027-08-20');
    expect(newerCalendar(bundled, same)).toBe(same);
    expect(newerCalendar(bundled, later)).toBe(later);
  });

  it('is the bundled one when the server’s is older', () => {
    expect(newerCalendar(bundled, checkedOn('2027-05-31'))).toBe(bundled);
  });
});
