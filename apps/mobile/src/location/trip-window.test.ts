import { describe, expect, it } from 'vitest';
import {
  at,
  backup,
  monitorOf,
  outbound,
  PLAN_ID,
  primary,
  returnTrip,
  timetableForecast,
  todayResponse,
} from '../today/fixtures';
import { activeTripWindow, tripWindowOf } from './trip-window';

// Founder decision 2026-12-07 / CLAUDE.md §15 "Trip window": from 20 minutes before the leave
// time until arrival, outbound only. Fixture plan: leave 8:32 (13:32Z), at the building 9:05
// (14:05Z), so the window is 13:12Z up to 14:05Z.

describe('activeTripWindow', () => {
  const today = todayResponse([outbound(), returnTrip()]);

  it('opens exactly 20 minutes before the leave time', () => {
    expect(activeTripWindow(today, at('13:11') + 59_999)).toBeNull();
    expect(activeTripWindow(today, at('13:12'))?.planId).toBe(PLAN_ID);
  });

  it('closes at arrival', () => {
    expect(activeTripWindow(today, at('14:05') - 1)?.planId).toBe(PLAN_ID);
    expect(activeTripWindow(today, at('14:05'))).toBeNull();
  });

  it('is null with no answer yet', () => {
    expect(activeTripWindow(undefined, at('13:30'))).toBeNull();
  });

  it('never opens for a trip home', () => {
    const home = returnTrip({ leave_at: primary.leave_at, primary });
    expect(tripWindowOf(home)).toBeNull();
    expect(activeTripWindow(todayResponse([home]), at('13:30'))).toBeNull();
  });

  it.each(['SKIPPED', 'NO_ROUTE', 'DONE', 'EXPIRED'])(
    'is closed for a plan in state %s',
    (state) => {
      expect(activeTripWindow(todayResponse([outbound({ state })]), at('13:30'))).toBeNull();
    },
  );

  it.each(['DONE', 'EXPIRED'])('is closed once the monitor phase is %s', (phase) => {
    const c = outbound({ state: 'MONITORING', monitor: monitorOf({ phase }) });
    expect(activeTripWindow(todayResponse([c]), at('13:30'))).toBeNull();
  });

  it('stays open after a re-plan (REPLANNED, LEAVE_SENT)', () => {
    for (const phase of ['REPLANNED', 'LEAVE_SENT']) {
      const c = outbound({ state: phase, monitor: monitorOf({ phase }) });
      expect(activeTripWindow(todayResponse([c]), at('13:30'))?.planId).toBe(PLAN_ID);
    }
  });

  it('uses only the part the plan and the live forecast agree on', () => {
    // Bus 6 min late: forecast leave 8:38, arrival 9:11. Plan still says leave 8:32, at 9:05.
    const late = monitorOf({
      forecast: {
        primary: timetableForecast(primary, {
          leave_at: '2026-11-26T13:38:00Z',
          door_arrival_at: '2026-11-26T14:11:00Z',
          departs_at: '2026-11-26T13:46:00Z',
          time_source: 'live',
          scheduled_reason: null,
        }),
      },
    });
    const w = tripWindowOf(outbound({ state: 'MONITORING', monitor: late }));
    expect(w).toEqual({ planId: PLAN_ID, startsAt: at('13:18'), endsAt: at('14:05') });
  });

  it('follows the switched bus once the monitor watches the backup', () => {
    // After a re-plan the plan row keeps its old leave time; the monitor watches the 8:55.
    const switched = monitorOf({
      phase: 'REPLANNED',
      primary: backup,
      backup: null,
      forecast: { primary: timetableForecast(backup), backup: null },
    });
    const c = outbound({ state: 'REPLANNED', leave_at: backup.leave_at, monitor: switched });
    expect(tripWindowOf(c)).toEqual({
      planId: PLAN_ID,
      startsAt: at('13:27'),
      endsAt: at('14:05'),
    });
  });

  it('has no window without a leave time or a bus', () => {
    expect(tripWindowOf(outbound({ leave_at: null, primary: null }))).toBeNull();
  });

  it('picks the commute that ends first when two windows overlap', () => {
    const second = outbound({
      id: '9e0b7d3e-6c2f-4a8e-8d1b-3e4f5a6b7c33',
      leave_at: '2026-11-26T13:40:00Z',
      primary: {
        ...primary,
        leave_at: '2026-11-26T13:40:00Z',
        door_arrival_at: '2026-11-26T14:30:00Z',
      },
    });
    expect(activeTripWindow(todayResponse([second, outbound()]), at('13:30'))?.planId).toBe(
      PLAN_ID,
    );
  });
});
