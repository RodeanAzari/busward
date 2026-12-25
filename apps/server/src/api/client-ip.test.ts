import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { systemClock } from '@busward/shared';
import { buildApp } from '../app.ts';
import { limitKey } from './client-ip.ts';
import { LIMITS } from './rate-limit.ts';

// Every request on Fly arrives from fly-proxy, so all clients share this peer address.
const PROXY = '172.16.0.2';

// /v1/health never touches the pool; a pool is lazy and connects only when queried.
const app = (trustFlyClientIp: boolean) =>
  buildApp({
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
    trustFlyClientIp,
  });

type App = ReturnType<typeof app>;

const health = (a: App, header?: string, remoteAddress = PROXY) =>
  a.inject({
    url: '/v1/health',
    remoteAddress,
    headers: header === undefined ? {} : { 'fly-client-ip': header },
  });

/** Use up the per-IP limit for one key. */
async function exhaust(a: App, header?: string, remoteAddress = PROXY): Promise<void> {
  for (let i = 0; i < LIMITS.ip.max; i++) {
    expect((await health(a, header, remoteAddress)).statusCode).toBe(200);
  }
  expect((await health(a, header, remoteAddress)).statusCode).toBe(429);
}

describe('limitKey', () => {
  it.each([
    ['203.0.113.5', '203.0.113.5'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    ['2001:0DB8:0001:0002::9', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['2001:db8:1::', '2001:db8:1:0::/64'],
    ['::1', '0:0:0:0::/64'],
    ['fe80::1%eth0', 'fe80:0:0:0::/64'],
    // IPv4 written as IPv6 must not put every IPv4 client under one key.
    ['::ffff:203.0.113.5', '203.0.113.5'],
    ['::ffff:cb00:7105', '203.0.113.5'],
    ['not-an-ip', 'not-an-ip'],
  ])('%s → %s', (ip, key) => {
    expect(limitKey(ip)).toBe(key);
  });
});

describe('per-IP rate limits behind a proxy (§10.3)', () => {
  it('a new IPv6 address in the same /64 is the same client (F8)', async () => {
    const a = app(true);
    for (let i = 0; i < LIMITS.ip.max; i++) {
      const address = `2001:db8:1:2::${(i + 1).toString(16)}`;
      expect((await health(a, address)).statusCode).toBe(200);
    }
    expect((await health(a, '2001:db8:1:2:ffff::1')).statusCode).toBe(429);
    expect((await health(a, '2001:db8:1:3::1')).statusCode).toBe(200);
  });

  it('when trusted, two clients behind the same proxy get separate limits', async () => {
    const a = app(true);
    await exhaust(a, '203.0.113.5');
    expect((await health(a, '203.0.113.6')).statusCode).toBe(200);
    expect((await health(a, '2001:db8::1')).statusCode).toBe(200);
    // The limited client stays limited, whatever peer it seems to come from.
    expect((await health(a, '203.0.113.5', '10.0.0.9')).statusCode).toBe(429);
  });

  it('when not trusted, the header is ignored: a client cannot pick a fresh key', async () => {
    const a = app(false);
    await exhaust(a, '203.0.113.5');
    expect((await health(a, '203.0.113.6')).statusCode).toBe(429);
    expect((await health(a)).statusCode).toBe(429);
    expect((await health(a, '203.0.113.6', '10.0.0.9')).statusCode).toBe(200);
  });

  it('when trusted, a missing, blank or garbage header falls back to the peer address', async () => {
    const a = app(true);
    await exhaust(a, 'not-an-ip');
    for (const header of [undefined, '', '   ', 'x'.repeat(200), '203.0.113.7, 203.0.113.8']) {
      expect((await health(a, header)).statusCode).toBe(429);
    }
    // Other peers are unaffected, and a valid header still gets its own key.
    expect((await health(a, 'not-an-ip', '10.0.0.9')).statusCode).toBe(200);
    expect((await health(a, '203.0.113.7')).statusCode).toBe(200);
  });

  it('trims surrounding whitespace from a valid header', async () => {
    const a = app(true);
    await exhaust(a, '203.0.113.5');
    expect((await health(a, ' 203.0.113.5 ', '10.0.0.9')).statusCode).toBe(429);
  });
});
