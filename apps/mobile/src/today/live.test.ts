import { describe, expect, it } from 'vitest';
import { statusPillContent } from '../components/pill';
import { departuresAt, DATE, HOME, primary } from './fixtures';
import { departureStatus, liveInfoFor, shiftOf } from './live';

// §5.5: always tell the truth about confidence; never present a scheduled time as live.

const leg = primary.legs[0];
if (leg === undefined) throw new Error('fixture has no leg');

describe('liveInfoFor', () => {
  it('is live with the delay when LTC predicts this trip', () => {
    const d = departuresAt(HOME, [
      { expected_at: `${DATE}T13:43:00Z`, status: 'late', delay_minutes: 3 },
    ]);
    expect(liveInfoFor(d, leg)).toEqual({ kind: 'live', delaySecs: 180 });
  });

  it('an early bus has a negative delay (it can leave before the student gets there)', () => {
    const d = departuresAt(HOME, [
      { expected_at: `${DATE}T13:36:00Z`, status: 'early', delay_minutes: -4 },
    ]);
    expect(liveInfoFor(d, leg)).toEqual({ kind: 'live', delaySecs: -240 });
  });

  it('is scheduled when the trip has no live prediction', () => {
    const d = departuresAt(HOME, [
      { time_source: 'scheduled', status: 'scheduled', delay_minutes: null },
    ]);
    expect(liveInfoFor(d, leg)).toEqual({ kind: 'scheduled' });
  });

  it('is scheduled when the feed is stale or down, even if a row says live', () => {
    for (const realtime of ['stale', 'unavailable'] as const) {
      const d = departuresAt(HOME, [{}], realtime);
      expect(liveInfoFor(d, leg)).toEqual({ kind: 'scheduled' });
    }
  });

  it('is scheduled when there is no answer (offline, loading)', () => {
    expect(liveInfoFor(undefined, leg)).toEqual({ kind: 'scheduled' });
  });

  it('matches on trip_id and service_date: another day of the same trip is not this bus', () => {
    const otherDay = departuresAt(HOME, [{ service_date: '2026-11-27' }]);
    expect(liveInfoFor(otherDay, leg)).toEqual({ kind: 'scheduled' });
    const otherTrip = departuresAt(HOME, [{ trip_id: '2314126' }]);
    expect(liveInfoFor(otherTrip, leg)).toEqual({ kind: 'scheduled' });
  });

  it('ignores an answer for another stop', () => {
    expect(liveInfoFor(departuresAt('WESTCAM1', [{}]), leg)).toEqual({ kind: 'scheduled' });
  });

  it('reports a cancelled trip and a skipped stop', () => {
    const cancelled = departuresAt(HOME, [
      { status: 'cancelled', time_source: 'scheduled', delay_minutes: null },
    ]);
    expect(liveInfoFor(cancelled, leg)).toEqual({ kind: 'cancelled' });
    const skipped = departuresAt(HOME, [
      { status: 'skipped', time_source: 'scheduled', delay_minutes: null },
    ]);
    expect(liveInfoFor(skipped, leg)).toEqual({ kind: 'skipped' });
  });
});

describe('departureStatus and shiftOf', () => {
  it('shifts only by a live delay', () => {
    expect(shiftOf({ kind: 'live', delaySecs: 180 })).toBe(180);
    expect(shiftOf({ kind: 'scheduled' })).toBe(0);
    expect(shiftOf({ kind: 'cancelled' })).toBe(0);
  });

  it('pill words say live or scheduled, late or early', () => {
    const text = (delaySecs: number) => {
      const st = departureStatus({ kind: 'live', delaySecs });
      return st === null ? null : statusPillContent(st).text;
    };
    expect(text(180)).toBe('Live · 3 min late');
    expect(text(-240)).toBe('Live · 4 min early');
    expect(text(20)).toBe('Live · on time');
    const scheduled = departureStatus({ kind: 'scheduled' });
    expect(scheduled === null ? null : statusPillContent(scheduled).text).toBe(
      'Scheduled · no live data',
    );
    expect(departureStatus({ kind: 'cancelled' })).toBeNull();
  });
});
