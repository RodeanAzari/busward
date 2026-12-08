import { describe, expect, it, vi } from 'vitest';
import {
  createFeedHealth,
  DEFAULT_QUIET_HOURS,
  evaluateFeedHealth,
  inQuietWindow,
  parseQuietWindow,
  REALTIME_DOWN_AFTER_SECONDS,
  STARTUP_GRACE_SECONDS,
  type FeedHealthInput,
} from './feed-health.ts';

const I = (iso: string) => Temporal.Instant.from(iso);
const quiet = parseQuietWindow(DEFAULT_QUIET_HOURS);

// 2026-12-08 12:00 Toronto (EST) = 17:00Z: midday, outside the quiet window.
const NOON = I('2026-12-08T17:00:00Z');
const healthy: FeedHealthInput = {
  now: NOON,
  startedAt: NOON.subtract({ hours: 5 }),
  polling: true,
  realtimeAgeSeconds: 20,
  quiet,
  lastStaticRefresh: 'ok',
  staticCoversToday: true,
};

describe('thresholds (CLAUDE.md §5.5)', () => {
  it('real-time is "down" after 15 minutes, and the start-up grace is the same 15 minutes', () => {
    expect(REALTIME_DOWN_AFTER_SECONDS).toBe(15 * 60);
    expect(STARTUP_GRACE_SECONDS).toBe(15 * 60);
  });

  it('default quiet hours are 02:00–05:30 Toronto (no LTC service 02:03–05:26)', () => {
    expect(DEFAULT_QUIET_HOURS).toBe('02:00-05:30');
  });
});

describe('evaluateFeedHealth: real-time', () => {
  it('is ok with a fresh feed', () => {
    expect(evaluateFeedHealth(healthy)).toEqual({ status: 'ok', realtime: 'ok', static: 'ok' });
  });

  it('is still ok at exactly 15 minutes old, and down one second later', () => {
    expect(evaluateFeedHealth({ ...healthy, realtimeAgeSeconds: 900 }).realtime).toBe('ok');
    const down = evaluateFeedHealth({ ...healthy, realtimeAgeSeconds: 901 });
    expect(down).toEqual({ status: 'unhealthy', realtime: 'down', static: 'ok' });
  });

  it('a feed merely stale (> 120 s) is not "down": the engine already falls back to the schedule', () => {
    expect(evaluateFeedHealth({ ...healthy, realtimeAgeSeconds: 121 }).status).toBe('ok');
  });

  it('nothing received since boot: starting for 15 minutes, then down', () => {
    const none = { ...healthy, realtimeAgeSeconds: null };
    expect(evaluateFeedHealth({ ...none, startedAt: NOON }).realtime).toBe('starting');
    expect(
      evaluateFeedHealth({ ...none, startedAt: NOON.subtract({ seconds: 900 }) }),
    ).toMatchObject({ status: 'ok', realtime: 'starting' });
    expect(
      evaluateFeedHealth({ ...none, startedAt: NOON.subtract({ seconds: 901 }) }),
    ).toMatchObject({ status: 'unhealthy', realtime: 'down' });
  });

  it('an old feed just after boot is down, not starting (we know it is old)', () => {
    expect(
      evaluateFeedHealth({ ...healthy, startedAt: NOON, realtimeAgeSeconds: 3600 }).realtime,
    ).toBe('down');
  });

  it('a process that does not poll cannot vouch for the feed', () => {
    expect(
      evaluateFeedHealth({ ...healthy, polling: false, realtimeAgeSeconds: null }),
    ).toMatchObject({ status: 'unhealthy', realtime: 'not_polling' });
  });

  it('overnight (quiet hours) a silent feed is quiet, not down; a fresh one is still ok', () => {
    const at3am = I('2026-12-08T08:00:00Z'); // 03:00 EST
    const old = { ...healthy, now: at3am, realtimeAgeSeconds: 3 * 3600 };
    expect(evaluateFeedHealth(old)).toEqual({ status: 'ok', realtime: 'quiet', static: 'ok' });
    expect(evaluateFeedHealth({ ...old, realtimeAgeSeconds: 30 }).realtime).toBe('ok');
    expect(
      evaluateFeedHealth({
        ...old,
        realtimeAgeSeconds: null,
        startedAt: at3am.subtract({ hours: 2 }),
      }).realtime,
    ).toBe('quiet');
  });

  it('with quiet hours off, a silent feed at 03:00 is down', () => {
    const at3am = I('2026-12-08T08:00:00Z');
    expect(
      evaluateFeedHealth({ ...healthy, now: at3am, quiet: null, realtimeAgeSeconds: 3 * 3600 })
        .realtime,
    ).toBe('down');
  });
});

describe('evaluateFeedHealth: static', () => {
  it('a refresh that failed validation is unhealthy even while the old version still covers today', () => {
    expect(evaluateFeedHealth({ ...healthy, lastStaticRefresh: 'invalid' })).toEqual({
      status: 'unhealthy',
      realtime: 'ok',
      static: 'invalid',
    });
  });

  it('no refresh finished since boot is not by itself a failure', () => {
    expect(evaluateFeedHealth({ ...healthy, lastStaticRefresh: null }).static).toBe('ok');
  });

  it('no loaded version covering today is unhealthy, and outranks a failed validation', () => {
    expect(evaluateFeedHealth({ ...healthy, staticCoversToday: false })).toMatchObject({
      status: 'unhealthy',
      static: 'not_covering_today',
    });
    expect(
      evaluateFeedHealth({ ...healthy, staticCoversToday: false, lastStaticRefresh: 'invalid' })
        .static,
    ).toBe('not_covering_today');
  });

  it('a version lookup that failed is unknown, which is unhealthy (null never means fine)', () => {
    expect(evaluateFeedHealth({ ...healthy, staticCoversToday: null })).toMatchObject({
      status: 'unhealthy',
      static: 'unknown',
    });
  });

  it('reports both checks when both fail', () => {
    expect(
      evaluateFeedHealth({ ...healthy, realtimeAgeSeconds: 5000, lastStaticRefresh: 'invalid' }),
    ).toEqual({ status: 'unhealthy', realtime: 'down', static: 'invalid' });
  });
});

describe('parseQuietWindow / inQuietWindow (America/Toronto wall clock)', () => {
  it('parses "HH:MM-HH:MM" and "off"', () => {
    expect(parseQuietWindow('off')).toBeNull();
    const w = parseQuietWindow('02:00-05:30');
    expect(w?.start.toString()).toBe('02:00:00');
    expect(w?.end.toString()).toBe('05:30:00');
  });

  it('rejects malformed, impossible or empty windows', () => {
    for (const bad of [
      '',
      '2:00-5:30',
      '02:00-25:00',
      '02:00',
      '02:00-02:00',
      'on',
      '02:60-03:00',
    ]) {
      expect(() => parseQuietWindow(bad), bad).toThrow();
    }
  });

  it('includes the start and excludes the end', () => {
    const w = parseQuietWindow('02:00-05:30');
    if (w === null) throw new Error('expected a window');
    expect(inQuietWindow(I('2026-12-08T06:59:59Z'), w)).toBe(false); // 01:59:59 EST
    expect(inQuietWindow(I('2026-12-08T07:00:00Z'), w)).toBe(true); // 02:00 EST
    expect(inQuietWindow(I('2026-12-08T10:29:59Z'), w)).toBe(true); // 05:29:59 EST
    expect(inQuietWindow(I('2026-12-08T10:30:00Z'), w)).toBe(false); // 05:30 EST
  });

  it('uses Toronto time, not UTC (EDT in summer)', () => {
    const w = parseQuietWindow('02:00-05:30');
    if (w === null) throw new Error('expected a window');
    expect(inQuietWindow(I('2027-06-01T06:30:00Z'), w)).toBe(true); // 02:30 EDT
    expect(inQuietWindow(I('2027-06-01T03:00:00Z'), w)).toBe(false); // 23:00 EDT
  });

  it('a window may wrap midnight', () => {
    const w = parseQuietWindow('23:00-01:00');
    if (w === null) throw new Error('expected a window');
    expect(inQuietWindow(I('2026-12-08T04:30:00Z'), w)).toBe(true); // 23:30 EST
    expect(inQuietWindow(I('2026-12-08T05:30:00Z'), w)).toBe(true); // 00:30 EST
    expect(inQuietWindow(I('2026-12-08T06:00:00Z'), w)).toBe(false); // 01:00 EST
    expect(inQuietWindow(I('2026-12-08T03:59:00Z'), w)).toBe(false); // 22:59 EST
  });
});

describe('createFeedHealth: transition logging', () => {
  function setup() {
    let now = NOON;
    let age: number | null = 20;
    let covers: boolean | Error = true;
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const health = createFeedHealth({
      clock: () => now,
      startedAt: NOON.subtract({ hours: 1 }),
      polling: true,
      realtimeAgeSeconds: () => age,
      staticCoversToday: () =>
        covers instanceof Error ? Promise.reject(covers) : Promise.resolve(covers),
      quiet,
      log,
    });
    return {
      health,
      log,
      setAge: (a: number | null) => {
        age = a;
      },
      setCovers: (c: boolean | Error) => {
        covers = c;
      },
      setNow: (n: Temporal.Instant) => {
        now = n;
      },
    };
  }

  it('logs nothing while healthy', async () => {
    const { health, log } = setup();
    expect(await health.check()).toEqual({ status: 'ok', realtime: 'ok', static: 'ok' });
    await health.check();
    expect(log.error).not.toHaveBeenCalled();
    expect(log.info).not.toHaveBeenCalled();
  });

  it('logs an error once on going down, then info once on recovery', async () => {
    const { health, log, setAge } = setup();
    await health.check();
    setAge(1000);
    expect((await health.check()).realtime).toBe('down');
    await health.check();
    await health.check();
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(log.error).toHaveBeenCalledWith(
      { check: 'realtime', from: 'ok', to: 'down', ageSeconds: 1000 },
      expect.any(String),
    );
    setAge(10);
    await health.check();
    await health.check();
    expect(log.info).toHaveBeenCalledTimes(1);
    expect(log.info).toHaveBeenCalledWith(
      { check: 'realtime', from: 'down', to: 'ok', ageSeconds: 10 },
      expect.any(String),
    );
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it('logs an error when the first check after boot is already unhealthy', async () => {
    const { health, log, setCovers } = setup();
    setCovers(false);
    expect((await health.check()).static).toBe('not_covering_today');
    expect(log.error).toHaveBeenCalledWith(
      { check: 'static', from: null, to: 'not_covering_today' },
      expect.any(String),
    );
  });

  it('a validation failure stays unhealthy until a later refresh succeeds', async () => {
    const { health, log } = setup();
    await health.check();
    health.recordStaticRefresh('invalid');
    expect((await health.check()).static).toBe('invalid');
    expect((await health.check()).static).toBe('invalid');
    expect(log.error).toHaveBeenCalledTimes(1);
    health.recordStaticRefresh('ok');
    expect(await health.check()).toEqual({ status: 'ok', realtime: 'ok', static: 'ok' });
    expect(log.info).toHaveBeenCalledWith(
      { check: 'static', from: 'invalid', to: 'ok' },
      expect.any(String),
    );
  });

  it('a failed version lookup is unknown, logged without the error text', async () => {
    const { health, log, setCovers } = setup();
    setCovers(new Error('connection refused'));
    expect((await health.check()).static).toBe('unknown');
    expect(log.error).toHaveBeenCalledWith(
      { check: 'static', from: null, to: 'unknown' },
      expect.any(String),
    );
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it('moving into quiet hours is logged at info (shows when LTC goes silent overnight)', async () => {
    const { health, log, setAge, setNow } = setup();
    await health.check();
    setNow(I('2026-12-08T08:00:00Z')); // 03:00 EST
    setAge(3600);
    expect(await health.check()).toEqual({ status: 'ok', realtime: 'quiet', static: 'ok' });
    expect(log.error).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledWith(
      { check: 'realtime', from: 'ok', to: 'quiet', ageSeconds: 3600 },
      expect.any(String),
    );
  });
});
