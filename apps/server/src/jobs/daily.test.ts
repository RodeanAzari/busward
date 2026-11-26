import { describe, expect, it } from 'vitest';
import { nextRunAt, runDaily } from './daily.ts';

const I = (iso: string) => Temporal.Instant.from(iso);
const T = (s: string) => Temporal.PlainTime.from(s);

describe('nextRunAt (America/Toronto)', () => {
  it('runs later today when the time has not passed (EST: 03:30 = 08:30Z)', () => {
    expect(nextRunAt(I('2026-11-25T08:00:00Z'), T('03:30')).toString()).toBe(
      '2026-11-25T08:30:00Z',
    );
  });

  it('runs tomorrow when the time has passed, or is exactly now', () => {
    expect(nextRunAt(I('2026-11-25T09:00:00Z'), T('03:30')).toString()).toBe(
      '2026-11-26T08:30:00Z',
    );
    expect(nextRunAt(I('2026-11-25T08:30:00Z'), T('03:30')).toString()).toBe(
      '2026-11-26T08:30:00Z',
    );
  });

  it('uses the Toronto date, not the UTC date (evening in Toronto is next day in UTC)', () => {
    // 2026-11-25 23:00 Toronto = 2026-11-26T04:00Z; next 03:30 Toronto is the 26th, 08:30Z.
    expect(nextRunAt(I('2026-11-26T04:00:00Z'), T('03:30')).toString()).toBe(
      '2026-11-26T08:30:00Z',
    );
  });

  it('spring forward 2027-03-14: 03:30 is EDT (07:30Z), one hour earlier in UTC', () => {
    expect(nextRunAt(I('2027-03-13T12:00:00Z'), T('03:30')).toString()).toBe(
      '2027-03-14T07:30:00Z',
    );
    // 02:30 does not exist that day; it runs at 03:30 EDT, the first instant after the gap.
    expect(nextRunAt(I('2027-03-13T12:00:00Z'), T('02:30')).toString()).toBe(
      '2027-03-14T07:30:00Z',
    );
  });

  it('fall back 2026-11-01: 03:30 is EST (08:30Z); a repeated 01:30 runs once, at the first', () => {
    expect(nextRunAt(I('2026-10-31T12:00:00Z'), T('03:30')).toString()).toBe(
      '2026-11-01T08:30:00Z',
    );
    expect(nextRunAt(I('2026-10-31T12:00:00Z'), T('01:30')).toString()).toBe(
      '2026-11-01T05:30:00Z',
    );
    // After the first 01:30 the next run is the following day, not the repeat an hour later.
    expect(nextRunAt(I('2026-11-01T05:30:00Z'), T('01:30')).toString()).toBe(
      '2026-11-02T06:30:00Z',
    );
  });
});

describe('runDaily', () => {
  it('sleeps until each run, keeps going after a failure, and stops when aborted', async () => {
    let now = I('2026-11-25T08:00:00Z');
    const runs: string[] = [];
    const errors: string[] = [];
    const sleeps: number[] = [];
    const controller = new AbortController();
    await runDaily(
      'test',
      T('03:30'),
      () => {
        runs.push(now.toString());
        if (runs.length === 1) return Promise.reject(new Error('boom'));
        if (runs.length === 3) controller.abort();
        return Promise.resolve();
      },
      {
        clock: () => now,
        log: { info: () => undefined, error: (_o, msg) => errors.push(msg) },
        sleep: (ms) => {
          sleeps.push(ms);
          now = now.add({ milliseconds: ms });
          return Promise.resolve();
        },
      },
      controller.signal,
    );
    expect(runs).toEqual(['2026-11-25T08:30:00Z', '2026-11-26T08:30:00Z', '2026-11-27T08:30:00Z']);
    expect(sleeps[0]).toBe(30 * 60_000);
    expect(errors).toEqual(['daily job failed']);
  });

  it('does not run the job if aborted while sleeping', async () => {
    const controller = new AbortController();
    let ran = false;
    await runDaily(
      'test',
      T('03:30'),
      () => {
        ran = true;
        return Promise.resolve();
      },
      {
        clock: () => I('2026-11-25T08:00:00Z'),
        log: { info: () => undefined, error: () => undefined },
        sleep: () => {
          controller.abort();
          return Promise.resolve();
        },
      },
      controller.signal,
    );
    expect(ran).toBe(false);
  });
});
