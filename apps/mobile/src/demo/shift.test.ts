import { describe, expect, it } from 'vitest';
import { occursOn } from '../schedule/week';
import { formatClock, torontoSecsOfDay } from '../today/time';
import { item } from '../today/fixtures';
import { ANCHOR, demoRecording, FRAME_ATS } from './fixtures';
import { dayOffset, demoShift, frameAt, shiftScheduleItem, shiftValue } from './shift';

// The demo's clock rules (shift.ts header). The recording starts Thursday 2026-11-26 8:20
// Toronto (13:20Z); its class is Thursdays 9:30–10:30.

const MIN = 60_000;
const at = (iso: string) => Date.parse(iso);

describe('demoShift', () => {
  it('maps the recorded instant onto the viewer, in whole minutes, never after now', () => {
    const now = at('2026-12-07T15:07:42.500Z');
    const shift = demoShift(ANCHOR, now);
    expect(shift % MIN).toBe(0);
    const mapped = at(ANCHOR) + shift;
    expect(mapped).toBeLessThanOrEqual(now);
    expect(now - mapped).toBeLessThan(MIN);
  });

  it('is positive when the viewer is after the recording (a flipped sign would go back in time)', () => {
    expect(demoShift(ANCHOR, at(ANCHOR) + 3 * 86_400_000)).toBe(3 * 86_400_000);
  });
});

describe('shiftValue', () => {
  const shift = 11 * 86_400_000 + 5 * 3600_000; // 11 days and 5 hours later

  it('moves every instant, moves service dates by days, and leaves other strings alone', () => {
    const moved = shiftValue(
      {
        leave_at: '2026-11-26T13:32:00Z',
        nested: [{ expected_at: '2026-11-26T13:41:00.000Z', service_date: '2026-11-26' }],
        date: '2026-11-26',
        trip_id: '2314125',
        header: 'Route 2 at 8:40',
        delay_minutes: 1,
        ends_at: null,
      },
      shift,
      11,
    );
    expect(moved).toEqual({
      leave_at: '2026-12-07T18:32:00.000Z',
      nested: [{ expected_at: '2026-12-07T18:41:00.000Z', service_date: '2026-12-07' }],
      // Not a service date: Today's `date` is set by the client from the viewer's clock.
      date: '2026-11-26',
      trip_id: '2314125',
      header: 'Route 2 at 8:40',
      delay_minutes: 1,
      ends_at: null,
    });
  });
});

describe('frameAt', () => {
  const frames = demoRecording().frames;
  const [f0, ...rest] = frames;
  if (f0 === undefined) throw new Error('no frames');
  const list = [f0, ...rest] as const;
  const shift = 7 * 86_400_000;
  const shown = (iso: string, deltaMs = 0) => frameAt(list, shift, at(iso) + shift + deltaMs).at;

  it('shows the first frame before the recording starts', () => {
    expect(shown(FRAME_ATS[0], -5 * MIN)).toBe(FRAME_ATS[0]);
  });

  it('switches to a frame exactly at its shifted time, not a moment before', () => {
    expect(shown(FRAME_ATS[1], -1)).toBe(FRAME_ATS[0]);
    expect(shown(FRAME_ATS[1])).toBe(FRAME_ATS[1]);
    expect(shown(FRAME_ATS[1], 9 * MIN)).toBe(FRAME_ATS[1]);
  });

  it('keeps the last frame after the recording ends', () => {
    expect(shown(FRAME_ATS[2])).toBe(FRAME_ATS[2]);
    expect(shown(FRAME_ATS[2], 6 * 3600_000)).toBe(FRAME_ATS[2]);
  });
});

describe('dayOffset', () => {
  it('counts Toronto calendar days, not UTC days', () => {
    // 2026-12-08T03:00Z is still Monday Dec 7 in Toronto: 11 days after Thursday Nov 26.
    expect(dayOffset(ANCHOR, demoShift(ANCHOR, at('2026-12-08T03:00:00Z')))).toBe(11);
    expect(dayOffset(ANCHOR, demoShift(ANCHOR, at('2026-12-08T05:00:00Z')))).toBe(12);
  });

  it('ignores the phone’s own time zone', () => {
    const saved = process.env.TZ;
    process.env.TZ = 'Asia/Tokyo';
    try {
      // 09:00 Thursday Dec 3 in Tokyo is 19:00 Wednesday Dec 2 in Toronto.
      expect(dayOffset(ANCHOR, demoShift(ANCHOR, at('2026-12-03T09:00:00+09:00')))).toBe(6);
    } finally {
      process.env.TZ = saved;
    }
  });
});

describe('shiftScheduleItem', () => {
  it('moves the class with its commute: time, weekday and dates', () => {
    // Demo started Monday Dec 7 at 22:00 Toronto: the 9:30 class (1 h 10 after the anchor)
    // is now at 23:10 Monday.
    const shift = demoShift(ANCHOR, at('2026-12-08T03:00:00Z'));
    const moved = shiftScheduleItem(item, ANCHOR, shift);
    expect(moved.start_secs).toBe(23 * 3600 + 10 * 60);
    // Ends after midnight: kept inside the day.
    expect(moved.end_secs).toBe(86_400);
    expect(moved.weekdays).toEqual([1]);
    expect(moved.first_date).toBe('2026-09-19');
    expect(moved.last_date).toBe('2026-12-19');
    expect(occursOn(moved, '2026-12-07')).toBe(true);
    // The commute's class start (anchor + 1 h 10, shifted) has the same Toronto clock.
    const classStart = at(ANCHOR) + 70 * MIN + shift;
    expect(torontoSecsOfDay(classStart)).toBe(moved.start_secs);
  });

  it('a demo started near midnight puts the class on the next day', () => {
    // Started 23:58 Monday Dec 7 Toronto: the class lands at 1:08 Tuesday Dec 8.
    const shift = demoShift(ANCHOR, at('2026-12-08T04:58:00Z'));
    const moved = shiftScheduleItem(item, ANCHOR, shift);
    expect(moved.weekdays).toEqual([2]);
    expect(moved.start_secs).toBe(1 * 3600 + 8 * 60);
    expect(moved.end_secs).toBe(2 * 3600 + 8 * 60);
    expect(occursOn(moved, '2026-12-08')).toBe(true);
    expect(occursOn(moved, '2026-12-07')).toBe(false);
    expect(formatClock(at(ANCHOR) + 70 * MIN + shift)).toBe('1:08');
  });

  it('is unchanged with no shift', () => {
    expect(shiftScheduleItem(item, ANCHOR, 0)).toEqual(item);
  });
});
