import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captureRealtime, captureStatic, sha256, stamp, type Fetcher } from './capture.ts';
import { LTC_FEEDS, USER_AGENT } from './sources.ts';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'bustle-capture-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const at = new Date('2026-11-24T13:05:09.123Z');
const clock = () => at;

/** Serves fixed bytes per URL and records the requests it received. */
function fakeFetch(bodies: Record<string, Uint8Array | number>) {
  const calls: { url: string; headers: Headers }[] = [];
  const fetcher: Fetcher = (url, init) => {
    calls.push({ url, headers: new Headers(init.headers) });
    const body = bodies[url];
    if (body === undefined) return Promise.reject(new Error(`unexpected ${url}`));
    if (typeof body === 'number') return Promise.resolve(new Response('nope', { status: body }));
    return Promise.resolve(
      new Response(body, { headers: { 'last-modified': 'Tue, 24 Nov 2026 13:05:00 GMT' } }),
    );
  };
  return { fetcher, calls };
}

const bytes = (...b: number[]) => new Uint8Array(b);
const rtBodies = {
  [LTC_FEEDS.tripUpdates]: bytes(1, 2, 3),
  [LTC_FEEDS.vehiclePositions]: bytes(4, 5),
  [LTC_FEEDS.alerts]: bytes(6),
};

describe('stamp', () => {
  it('makes a UTC, colon-free, second-resolution folder name', () => {
    expect(stamp(at)).toBe('2026-11-24T13-05-09Z');
  });
});

describe('captureRealtime', () => {
  it('writes each feed byte-for-byte with a manifest of hashes', async () => {
    const { fetcher, calls } = fakeFetch(rtBodies);
    const entries = await captureRealtime(fetcher, root, clock);

    const dir = join(root, 'rt', '2026-11-24T13-05-09Z');
    expect((await readdir(dir)).sort()).toEqual([
      'alerts.pb',
      'manifest.json',
      'tripUpdates.pb',
      'vehiclePositions.pb',
    ]);
    expect(new Uint8Array(await readFile(join(dir, 'tripUpdates.pb')))).toEqual(bytes(1, 2, 3));
    expect(new Uint8Array(await readFile(join(dir, 'alerts.pb')))).toEqual(bytes(6));

    const manifest: unknown = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
    expect(manifest).toEqual(entries);
    expect(entries.map((e) => [e.feed, e.bytes, e.sha256])).toEqual([
      ['tripUpdates', 3, sha256(bytes(1, 2, 3))],
      ['vehiclePositions', 2, sha256(bytes(4, 5))],
      ['alerts', 1, sha256(bytes(6))],
    ]);
    expect(entries[0]?.last_modified).toBe('Tue, 24 Nov 2026 13:05:00 GMT');
    expect(calls.every((c) => c.headers.get('user-agent') === USER_AGENT)).toBe(true);
  });

  it('fails loudly and writes nothing when any feed errors', async () => {
    const { fetcher } = fakeFetch({ ...rtBodies, [LTC_FEEDS.alerts]: 503 });
    await expect(captureRealtime(fetcher, root, clock)).rejects.toThrow(/HTTP 503/);
    expect(await readdir(root)).toEqual([]);
  });

  it('rejects an empty body rather than saving an empty snapshot', async () => {
    const { fetcher } = fakeFetch({ ...rtBodies, [LTC_FEEDS.vehiclePositions]: bytes() });
    await expect(captureRealtime(fetcher, root, clock)).rejects.toThrow(/empty body/);
    expect(await readdir(root)).toEqual([]);
  });
});

describe('captureStatic', () => {
  it('archives the zip under its hash and skips an identical one', async () => {
    const zip = bytes(80, 75, 3, 4);
    const { fetcher } = fakeFetch({ [LTC_FEEDS.static]: zip });

    const first = await captureStatic(fetcher, root, clock);
    expect(first.saved).toBe(true);
    expect(first.entry.file).toBe(join(root, 'static', `${sha256(zip)}.zip`));
    expect(new Uint8Array(await readFile(first.entry.file))).toEqual(zip);

    const second = await captureStatic(fetcher, root, clock);
    expect(second.saved).toBe(false);
    expect((await readdir(join(root, 'static'))).sort()).toEqual([
      `${sha256(zip)}.json`,
      `${sha256(zip)}.zip`,
    ]);
  });

  it('keeps both zips when the feed changes (old schedules cannot be re-downloaded)', async () => {
    await captureStatic(fakeFetch({ [LTC_FEEDS.static]: bytes(1) }).fetcher, root, clock);
    await captureStatic(fakeFetch({ [LTC_FEEDS.static]: bytes(2) }).fetcher, root, clock);
    const zips = (await readdir(join(root, 'static'))).filter((f) => f.endsWith('.zip'));
    expect(zips.sort()).toEqual([`${sha256(bytes(1))}.zip`, `${sha256(bytes(2))}.zip`].sort());
  });

  it('fails loudly on an HTTP error', async () => {
    const { fetcher } = fakeFetch({ [LTC_FEEDS.static]: 404 });
    await expect(captureStatic(fetcher, root, clock)).rejects.toThrow(/HTTP 404/);
  });
});
