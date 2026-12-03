import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Temporal as Polyfill } from 'temporal-polyfill/implementation';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addDays, daysBetween, isIsoDate, transitToday } from '../class-entry/dates';
import { weekdayOf } from '../schedule/week';
import { torontoSecondsOfDay } from '../stops/departures';
import { formatClock, formatDayHeading } from '../today/time';

// Node has Temporal built in, so every other mobile test runs on the native one. The phone
// (Hermes) may not, and then gets the polyfill (OPEN_QUESTIONS Q27). These tests run the
// mobile date code on the polyfill's own implementation, with the DST and calendar cases that
// matter (CLAUDE.md §4.2). They do not prove the polyfill runs on Hermes: only a device can.

const native = globalThis.Temporal;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('installing the polyfill', () => {
  it('keeps native Temporal where the runtime has it', async () => {
    await import('./temporal');
    expect(globalThis.Temporal).toBe(native);
  });

  it('adds Temporal where the runtime has none', () => {
    // The polyfill decides when its module loads, so this runs in a fresh Node process with
    // the built-in Temporal removed first, as on a phone without it.
    const script = `
      const native = globalThis.Temporal;
      delete globalThis.Temporal;
      await import(${JSON.stringify(new URL('./temporal.ts', import.meta.url).href)});
      console.log(JSON.stringify({
        installed: typeof globalThis.Temporal === 'object' && globalThis.Temporal !== native,
        today: Temporal.Instant.from('2026-11-26T04:30:00Z').toZonedDateTimeISO('America/Toronto').toPlainDate().toString(),
      }));
    `;
    const out = execFileSync(
      process.execPath,
      ['--no-warnings', '--input-type=module', '-e', script],
      {
        cwd: fileURLToPath(new URL('../..', import.meta.url)),
        encoding: 'utf8',
      },
    );
    expect(JSON.parse(out)).toEqual({ installed: true, today: '2026-11-25' });
  });
});

describe('mobile date code on the polyfill', () => {
  it('runs on the polyfill, not the native Temporal', () => {
    vi.stubGlobal('Temporal', Polyfill);
    expect(Polyfill).not.toBe(native);
    expect(globalThis.Temporal).toBe(Polyfill);
  });

  it('finds the Toronto date on both sides of midnight, in winter and summer', () => {
    vi.stubGlobal('Temporal', Polyfill);
    expect(transitToday(new Date('2026-11-26T04:30:00Z'))).toBe('2026-11-25');
    expect(transitToday(new Date('2026-11-26T05:00:00Z'))).toBe('2026-11-26');
    expect(transitToday(new Date('2026-07-01T03:59:00Z'))).toBe('2026-06-30');
    expect(transitToday(new Date('2026-07-01T04:00:00Z'))).toBe('2026-07-01');
  });

  it('reads Toronto clock times across both DST changes', () => {
    vi.stubGlobal('Temporal', Polyfill);
    // 2026-03-08 07:30Z is 3:30 EDT (the clocks went 2:00 → 3:00).
    expect(torontoSecondsOfDay('2026-03-08T07:30:00Z')).toBe(3 * 3600 + 30 * 60);
    // 2026-11-01 06:30Z is 1:30 EST, the second 1:30 of that night.
    expect(torontoSecondsOfDay('2026-11-01T06:30:00Z')).toBe(1 * 3600 + 30 * 60);
    expect(torontoSecondsOfDay('2026-11-26T20:15:00Z')).toBe(15 * 3600 + 15 * 60);
    expect(formatClock('2026-11-26T13:49:00Z')).toBe('8:49');
    expect(formatClock(Date.parse('2026-07-02T16:05:00Z'))).toBe('12:05');
  });

  it('does calendar arithmetic and checks dates', () => {
    vi.stubGlobal('Temporal', Polyfill);
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-14', 1)).toBe('2027-03-15');
    expect(daysBetween('2026-11-25', '2027-03-16')).toBe(111);
    expect(daysBetween('2027-03-16', '2026-11-25')).toBe(-111);
    expect(isIsoDate('2028-02-29')).toBe(true);
    expect(isIsoDate('2027-02-29')).toBe(false);
    expect(isIsoDate('20261125')).toBe(false);
    expect(weekdayOf('2026-11-29')).toBe(7);
    expect(formatDayHeading('2026-11-26')).toBe('Thursday, November 26');
  });
});
