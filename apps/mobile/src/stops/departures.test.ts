import { describe, expect, it } from 'vitest';
import { DeparturesResponse } from '../../../../packages/shared/src/api';
import {
  departureInstant,
  departureLabel,
  latelyNote,
  realtimeNote,
  routeName,
  routesOf,
  torontoSecondsOfDay,
  type Departure,
} from './departures';

function dep(fields: Partial<Departure> = {}): Departure {
  const parsed = DeparturesResponse.parse({
    stop_id: '1465',
    as_of: '2026-11-26T13:30:00Z',
    realtime: 'live',
    realtime_as_of: '2026-11-26T13:29:45Z',
    departures: [
      {
        trip_id: 't1',
        route_id: '02',
        route_short_name: '2',
        headsign: 'Natural Science',
        service_date: '2026-11-26',
        scheduled_at: '2026-11-26T13:40:00Z',
        expected_at: '2026-11-26T13:40:00Z',
        time_source: 'live',
        status: 'on_time',
        delay_minutes: 0,
        ...fields,
      },
    ],
  });
  const d = parsed.departures[0];
  if (d === undefined) throw new Error('no departure');
  return d;
}

describe('departureLabel (CLAUDE.md §5.5: live or scheduled, always in words)', () => {
  it('a scheduled time never says Live, whatever its status', () => {
    const l = departureLabel(
      dep({ time_source: 'scheduled', status: 'scheduled', delay_minutes: null }),
    );
    expect(l.text).toBe('Scheduled · no live data');
    expect(l.text).not.toMatch(/live ·|Live/);
  });

  it('live times say on time, late or early with the minutes', () => {
    expect(departureLabel(dep()).text).toBe('Live · on time');
    expect(departureLabel(dep({ status: 'late', delay_minutes: 8 })).text).toBe(
      'Live · 8 min late',
    );
    expect(departureLabel(dep({ status: 'early', delay_minutes: -4 })).text).toBe(
      'Live · 4 min early',
    );
    // The server calls 2 minutes "on time"; the rider still sees the 2 minutes, as on 10-stops.
    expect(departureLabel(dep({ status: 'on_time', delay_minutes: 2 })).text).toBe(
      'Live · 2 min late',
    );
  });

  it('works out the delay from the times when the feed gave none', () => {
    const d = dep({ expected_at: '2026-11-26T13:45:00Z', status: 'late', delay_minutes: null });
    expect(departureLabel(d).text).toBe('Live · 5 min late');
  });

  it('cancelled and not-stopping buses say so, in the warning tone', () => {
    expect(departureLabel(dep({ status: 'cancelled' }))).toEqual({
      text: 'Cancelled',
      tone: 'warn',
    });
    expect(departureLabel(dep({ status: 'skipped' }))).toEqual({
      text: 'Will not stop here',
      tone: 'warn',
    });
  });

  it('shows the timetabled time for cancelled and skipped, else the expected time', () => {
    const late = { scheduled_at: '2026-11-26T13:40:00Z', expected_at: '2026-11-26T13:48:00Z' };
    expect(departureInstant(dep({ ...late, status: 'late' }))).toBe(late.expected_at);
    expect(departureInstant(dep({ ...late, status: 'cancelled' }))).toBe(late.scheduled_at);
    expect(departureInstant(dep({ ...late, status: 'skipped' }))).toBe(late.scheduled_at);
  });
});

describe('torontoSecondsOfDay (CLAUDE.md §4.2: America/Toronto, not the device zone)', () => {
  it('uses EST in winter and EDT in summer', () => {
    expect(torontoSecondsOfDay('2026-11-26T13:40:00Z')).toBe(8 * 3600 + 40 * 60);
    expect(torontoSecondsOfDay('2026-07-02T12:40:00Z')).toBe(8 * 3600 + 40 * 60);
  });

  it('handles both DST change days', () => {
    // 2026-03-08: 2:00 EST becomes 3:00 EDT. 07:30Z is 3:30 EDT.
    expect(torontoSecondsOfDay('2026-03-08T07:30:00Z')).toBe(3 * 3600 + 30 * 60);
    // 2026-11-01: 2:00 EDT becomes 1:00 EST. 06:30Z is 1:30 EST.
    expect(torontoSecondsOfDay('2026-11-01T06:30:00Z')).toBe(1 * 3600 + 30 * 60);
  });

  it('is 0 at local midnight, not 24 h', () => {
    expect(torontoSecondsOfDay('2026-11-27T05:00:00Z')).toBe(0);
  });

  it('rejects text that is not an instant', () => {
    expect(() => torontoSecondsOfDay('soon')).toThrow();
  });
});

describe('routesOf', () => {
  it('lists each route once, in departure order', () => {
    const list = [dep({ route_id: '02' }), dep({ route_id: '102' }), dep({ route_id: '02' })];
    expect(routesOf(list)).toEqual(['02', '102']);
  });

  it('stops at the 20 routes the alerts endpoint takes and drops IDs it would reject', () => {
    const many = Array.from({ length: 25 }, (_, i) => dep({ route_id: `R${String(i)}` }));
    expect(routesOf(many)).toHaveLength(20);
    expect(routesOf([dep({ route_id: 'bad id' }), dep({ route_id: '06' })])).toEqual(['06']);
    expect(routesOf([])).toEqual([]);
  });
});

describe('routeName / realtimeNote', () => {
  it('prefers the short name riders know', () => {
    expect(routeName({ route_short_name: '2', route_id: '02' })).toBe('2');
    expect(routeName({ route_short_name: null, route_id: '02' })).toBe('02');
  });

  it('explains timetabled times when live data is stale or missing, and says nothing when live', () => {
    expect(realtimeNote('live')).toBeNull();
    expect(realtimeNote('stale')).toMatch(/timetable/);
    expect(realtimeNote('unavailable')).toMatch(/timetable/);
  });
});

describe('latelyNote (past lateness on a row)', () => {
  const reliability = { late_share: 0.5, weekdays: 14 };
  it('is shown for a bus that is coming, live or scheduled', () => {
    expect(latelyNote(dep({ reliability }))).toBe('Over 5 min late about half the time');
  });
  it('is left out for a cancelled or skipped bus, and without a figure', () => {
    for (const status of ['cancelled', 'skipped'] as const) {
      expect(latelyNote(dep({ reliability, status, time_source: 'scheduled' }))).toBeNull();
    }
    expect(latelyNote(dep())).toBeNull();
    expect(latelyNote(dep({ reliability: null }))).toBeNull();
  });
});
