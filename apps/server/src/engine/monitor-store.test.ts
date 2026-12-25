import { INITIAL_STATE } from '@busward/gtfs/monitor';
import { describe, expect, it } from 'vitest';
import { parseMonitorState } from './monitor-store.ts';

// commute_plans.monitor is JSON written by earlier builds too, so new fields must parse when
// absent (DECISIONS: two-poll confirmation, 2026-12-02).

describe('parseMonitorState', () => {
  const saved = {
    phase: 'HEADS_UP_SENT',
    sent: 1,
    counts: { heads_up: 1, leave_now: 0, update: 0, no_route: 0 },
    told: { leaveAt: '2026-12-02T13:33:00Z', tripId: '2314240' },
  };

  it('reads a state saved before `confirming` existed as confirming nothing', () => {
    expect(parseMonitorState(saved).confirming).toBeNull();
  });

  it('keeps the bus being confirmed across a save and load', () => {
    const state = parseMonitorState(
      JSON.parse(JSON.stringify({ ...saved, confirming: '2314240' })),
    );
    expect(state.confirming).toBe('2314240');
    expect(state.told?.leaveAt.toString()).toBe('2026-12-02T13:33:00Z');
  });

  it('reads a told bus saved before its departure was kept as no departure told (Q36)', () => {
    expect(parseMonitorState(saved).told?.departAt).toBeNull();
  });

  it('keeps the departure told across a save and load', () => {
    const told = { ...saved.told, departAt: '2026-12-02T13:38:00Z' };
    const state = parseMonitorState(JSON.parse(JSON.stringify({ ...saved, told })));
    expect(state.told?.departAt?.toString()).toBe('2026-12-02T13:38:00Z');
  });

  it('round-trips the initial state', () => {
    expect(parseMonitorState(JSON.parse(JSON.stringify(INITIAL_STATE)))).toEqual(INITIAL_STATE);
  });

  it('rejects a confirming value of the wrong type rather than guessing', () => {
    expect(() => parseMonitorState({ ...saved, confirming: 42 })).toThrow();
  });
});
