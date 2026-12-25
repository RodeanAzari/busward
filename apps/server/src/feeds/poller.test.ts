import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { decodeTripUpdates, type TripUpdatesFeed } from '@busward/gtfs/rt';
import { decodeAlerts, type AlertsFeed } from '@busward/gtfs/rt-alerts';
import type { Fetcher } from './capture.ts';
import { BodyTooLargeError } from './read-capped.ts';
import { LTC_FEEDS } from './sources.ts';
import {
  feedAgeSeconds,
  initialPollerState,
  isStale,
  MAX_RT_BODY_BYTES,
  nextDelayMs,
  pollOnce,
  runPoller,
  type PollerDeps,
} from './poller.ts';

// Three real Trip Updates snapshots, 30 s apart (header 00:53:52Z, 00:54:22Z, 00:54:52Z).
const dir = new URL('../../../../data/fixtures/ltc/2026-11-24/rt/', import.meta.url);
const SNAP = ['2026-11-25T00-54-12Z', '2026-11-25T00-54-43Z', '2026-11-25T00-55-14Z'].map(
  (s) => new Uint8Array(readFileSync(new URL(`${s}/tripUpdates.pb`, dir))),
);
const snap = (i: number): Uint8Array => {
  const s = SNAP[i];
  if (s === undefined) throw new Error(`no snapshot ${String(i)}`);
  return s;
};

type Reply = Response | Error;
const ok = (body: Uint8Array, headers: Record<string, string> = {}) =>
  new Response(body, { status: 200, headers });

/** A fetcher that answers from a script and records each request's headers. */
function scripted(replies: Reply[]) {
  const requests: Record<string, string>[] = [];
  const urls: string[] = [];
  const fetcher: Fetcher = (url, init) => {
    urls.push(url);
    requests.push({ ...(init.headers as Record<string, string>) });
    const next = replies.shift();
    if (next === undefined) return Promise.reject(new Error('script exhausted'));
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  };
  return { fetcher, requests, urls };
}

function deps(fetcher: Fetcher, overrides: Partial<PollerDeps<TripUpdatesFeed>> = {}) {
  const feeds: TripUpdatesFeed[] = [];
  const warnings: string[] = [];
  const d: PollerDeps<TripUpdatesFeed> = {
    name: 'trip updates',
    url: LTC_FEEDS.tripUpdates,
    decode: decodeTripUpdates,
    fetcher,
    clock: () => Temporal.Instant.from('2026-11-25T00:54:00Z'),
    userAgent: 'Busward-test (contact test@example.invalid)',
    log: { info: () => undefined, warn: (_o, msg) => warnings.push(msg) },
    onFeed: (f) => {
      feeds.push(f);
      return Promise.resolve();
    },
    ...overrides,
  };
  return { d, feeds, warnings };
}

describe('pollOnce', () => {
  it('fetches, decodes and hands over a new feed, then waits 30 s', async () => {
    const { fetcher, requests } = scripted([ok(snap(0))]);
    const { d, feeds } = deps(fetcher);
    const state = initialPollerState<TripUpdatesFeed>();
    expect(await pollOnce(state, d)).toBe(30_000);
    expect(feeds).toHaveLength(1);
    expect(state.latest?.timestamp.toString()).toBe('2026-11-25T00:53:52Z');
    expect(state.latest?.trips).toHaveLength(67);
    // §4.1: descriptive User-Agent; nothing conditional on the first request.
    expect(requests[0]).toEqual({ 'User-Agent': 'Busward-test (contact test@example.invalid)' });
  });

  it('sends the previous ETag and Last-Modified on the next request (conditional GET)', async () => {
    const lm = 'Wed, 25 Nov 2026 00:53:55 GMT';
    const { fetcher, requests } = scripted([
      ok(snap(0), { etag: '"abc"', 'last-modified': lm }),
      new Response(null, { status: 304 }),
    ]);
    const { d } = deps(fetcher);
    const state = initialPollerState<TripUpdatesFeed>();
    await pollOnce(state, d);
    await pollOnce(state, d);
    expect(requests[1]).toMatchObject({ 'If-None-Match': '"abc"', 'If-Modified-Since': lm });
  });

  it('on 304 keeps the last feed and does not call the handler', async () => {
    const { fetcher } = scripted([ok(snap(0)), new Response(null, { status: 304 })]);
    const { d, feeds } = deps(fetcher);
    const state = initialPollerState<TripUpdatesFeed>();
    await pollOnce(state, d);
    expect(await pollOnce(state, d)).toBe(30_000);
    expect(feeds).toHaveLength(1);
    expect(state.latest?.timestamp.toString()).toBe('2026-11-25T00:53:52Z');
  });

  it('ignores a body whose header timestamp is not newer than the last feed', async () => {
    const { fetcher } = scripted([ok(snap(1)), ok(snap(1)), ok(snap(0)), ok(snap(2))]);
    const { d, feeds } = deps(fetcher);
    const state = initialPollerState<TripUpdatesFeed>();
    for (let i = 0; i < 4; i++) await pollOnce(state, d);
    expect(feeds.map((f) => f.timestamp.toString())).toEqual([
      '2026-11-25T00:54:22Z',
      '2026-11-25T00:54:52Z',
    ]);
  });

  it('backs off 60 s, 120 s, 240 s, then caps at 5 min, and keeps the last good feed', async () => {
    const { fetcher } = scripted([
      ok(snap(0)),
      new Response('oops', { status: 500 }),
      new Error('ECONNRESET'),
      ok(new Uint8Array([0xff, 0xff, 0xff])), // not a FeedMessage
      new Response('busy', { status: 503 }),
      new Error('timeout'),
    ]);
    const { d, feeds, warnings } = deps(fetcher);
    const state = initialPollerState<TripUpdatesFeed>();
    await pollOnce(state, d);
    const delays = [];
    for (let i = 0; i < 5; i++) delays.push(await pollOnce(state, d));
    expect(delays).toEqual([60_000, 120_000, 240_000, 300_000, 300_000]);
    expect(feeds).toHaveLength(1);
    expect(state.latest?.timestamp.toString()).toBe('2026-11-25T00:53:52Z');
    expect(warnings.filter((w) => w === 'trip updates poll failed')).toHaveLength(5);
  });

  it('returns to 30 s after a success following errors', async () => {
    const { fetcher } = scripted([new Error('down'), new Error('down'), ok(snap(0))]);
    const { d } = deps(fetcher);
    const state = initialPollerState<TripUpdatesFeed>();
    await pollOnce(state, d);
    await pollOnce(state, d);
    expect(await pollOnce(state, d)).toBe(30_000);
    expect(state.consecutiveErrors).toBe(0);
  });

  it('a 304 after errors also resets the backoff', async () => {
    const { fetcher } = scripted([
      new Error('down'),
      new Response(null, { status: 304 }),
      new Error('down again'),
    ]);
    const { d } = deps(fetcher);
    const state = initialPollerState<TripUpdatesFeed>();
    await pollOnce(state, d);
    expect(await pollOnce(state, d)).toBe(30_000);
    // A fresh failure starts the backoff over, not where it left off.
    expect(await pollOnce(state, d)).toBe(60_000);
  });

  it('an oversized body is a failed poll: not decoded, backed off, last good feed kept', async () => {
    const over = new Uint8Array(MAX_RT_BODY_BYTES + 1);
    const { fetcher } = scripted([
      ok(snap(0)),
      ok(over), // no content-length header
      ok(over, { 'content-length': '1000' }), // header understates the body
      ok(snap(1)),
    ]);
    const errors: unknown[] = [];
    let decoded = 0;
    const { d, feeds } = deps(fetcher, {
      decode: (b) => (decoded++, decodeTripUpdates(b)),
      log: { info: () => undefined, warn: (o) => errors.push((o as { err?: unknown }).err) },
    });
    const state = initialPollerState<TripUpdatesFeed>();
    await pollOnce(state, d);
    expect(await pollOnce(state, d)).toBe(60_000);
    expect(await pollOnce(state, d)).toBe(120_000);
    expect(decoded).toBe(1);
    expect(errors).toHaveLength(2);
    expect(errors.every((e) => e instanceof BodyTooLargeError)).toBe(true);
    expect(state.latest?.timestamp.toString()).toBe('2026-11-25T00:53:52Z');
    // The next good feed is taken as usual.
    expect(await pollOnce(state, d)).toBe(30_000);
    expect(feeds).toHaveLength(2);
  });

  it('a redirect is a failed poll and is never followed (security review F11)', async () => {
    // Real fetch against a real server: the feeds are plain HTTP, so anyone on the path could
    // point us at an address inside our own network.
    const paths: string[] = [];
    const server = createServer((req, res) => {
      paths.push(req.url ?? '');
      if (req.url === '/feed') res.writeHead(302, { location: '/internal' }).end();
      else res.writeHead(200).end(snap(0));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const { d, feeds, warnings } = deps((url, init) => fetch(url, init), {
        url: `http://127.0.0.1:${String(port)}/feed`,
      });
      const state = initialPollerState<TripUpdatesFeed>();
      expect(await pollOnce(state, d)).toBe(60_000);
      expect(paths).toEqual(['/feed']);
      expect(feeds).toEqual([]);
      expect(warnings).toEqual(['trip updates poll failed']);
    } finally {
      server.close();
    }
  });

  it('a failing handler is logged; the feed is still kept and polling continues at 30 s', async () => {
    const { fetcher } = scripted([ok(snap(0))]);
    const { d, warnings } = deps(fetcher, {
      onFeed: () => Promise.reject(new Error('db down')),
    });
    const state = initialPollerState<TripUpdatesFeed>();
    expect(await pollOnce(state, d)).toBe(30_000);
    expect(state.latest).not.toBeNull();
    expect(warnings).toContain('trip updates handler failed');
  });
});

describe('pollOnce with another feed', () => {
  it('fetches the given URL and hands over that feed (Alerts)', async () => {
    const alertsPb = new Uint8Array(readFileSync(new URL('2026-11-25T00-54-12Z/alerts.pb', dir)));
    const { fetcher, urls } = scripted([ok(alertsPb)]);
    const got: AlertsFeed[] = [];
    const state = initialPollerState<AlertsFeed>();
    await pollOnce(state, {
      name: 'alerts',
      url: LTC_FEEDS.alerts,
      decode: decodeAlerts,
      fetcher,
      clock: () => Temporal.Instant.from('2026-11-25T00:54:00Z'),
      userAgent: 'Busward-test',
      log: { info: () => undefined, warn: () => undefined },
      onFeed: (f) => {
        got.push(f);
        return Promise.resolve();
      },
    });
    expect(urls).toEqual([LTC_FEEDS.alerts]);
    expect(got[0]?.alerts.length).toBeGreaterThan(0);
    expect(state.latest?.timestamp.toString()).toBe('2026-11-25T00:53:52Z');
  });
});

describe('nextDelayMs', () => {
  it('never polls faster than the feed refreshes, never waits more than 5 min', () => {
    for (let e = 0; e < 40; e++) {
      expect(nextDelayMs(e)).toBeGreaterThanOrEqual(30_000);
      expect(nextDelayMs(e)).toBeLessThanOrEqual(300_000);
    }
  });
});

describe('staleness (§4.1, §5.5)', () => {
  const at = (iso: string) => () => Temporal.Instant.from(iso);
  async function stateWith(i: number) {
    const { fetcher } = scripted([ok(snap(i))]);
    const state = initialPollerState<TripUpdatesFeed>();
    await pollOnce(state, deps(fetcher).d);
    return state;
  }

  it('is stale with no feed at all', () => {
    const state = initialPollerState<TripUpdatesFeed>();
    expect(feedAgeSeconds(state, at('2026-11-25T00:54:00Z'))).toBeNull();
    expect(isStale(state, at('2026-11-25T00:54:00Z'))).toBe(true);
  });

  it('is fresh up to 120 s after the header timestamp, stale after', async () => {
    const state = await stateWith(0); // header 00:53:52Z
    expect(feedAgeSeconds(state, at('2026-11-25T00:55:52Z'))).toBe(120);
    expect(isStale(state, at('2026-11-25T00:55:52Z'))).toBe(false);
    expect(isStale(state, at('2026-11-25T00:55:53Z'))).toBe(true);
  });
});

describe('runPoller', () => {
  it('stops when aborted', async () => {
    const { fetcher } = scripted([ok(snap(0)), ok(snap(1)), ok(snap(2))]);
    const { d, feeds } = deps(fetcher);
    const controller = new AbortController();
    const sleeps: number[] = [];
    await runPoller(initialPollerState<TripUpdatesFeed>(), d, controller.signal, (ms) => {
      sleeps.push(ms);
      if (sleeps.length === 2) controller.abort();
      return Promise.resolve();
    });
    expect(feeds).toHaveLength(2);
    expect(sleeps).toEqual([30_000, 30_000]);
  });
});
