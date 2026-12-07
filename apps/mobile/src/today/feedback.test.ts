import { describe, expect, it } from 'vitest';
import { ApiClientError } from '../api/errors';
import {
  afterFailure,
  createFeedbackMemory,
  feedbackCommute,
  memoryFeedbackStorage,
  parseRemembered,
  REMEMBERED_PLANS,
  rememberPlan,
  VERDICTS,
} from './feedback';
import {
  at,
  DATE,
  monitorOf,
  outbound,
  PLAN_ID,
  primary,
  RETURN_ID,
  returnTrip,
  todayResponse,
} from './fixtures';

// When Today asks "Was this alert right?" (CLAUDE.md §2.4 item 12): only about a trip the
// student was alerted for, only once it is over, and only once per plan.

const none = new Set<string>();
const LATER_ID = '9e2d4c1b-7a6f-4b3e-8c2d-1f0e9d8c7b33';
/** The default commute: leave 8:32, at the building 9:05 (14:05Z), target 9:20. */
const alerted = (over: Parameters<typeof outbound>[0] = {}) =>
  outbound({ state: 'LEAVE_SENT', monitor: monitorOf({ phase: 'LEAVE_SENT' }), ...over });
const ask = (commutes: ReturnType<typeof outbound>[], now: number, handled = none) =>
  feedbackCommute(todayResponse(commutes), handled, now)?.id ?? null;

describe('feedbackCommute', () => {
  it('asks once the alerted trip is over (arrival time passed), not before', () => {
    expect(ask([alerted()], at('13:50'))).toBeNull(); // on the bus
    expect(ask([alerted()], at('14:04'))).toBeNull(); // a minute before the building
    expect(ask([alerted()], at('14:05'))).toBe(PLAN_ID);
    expect(ask([alerted()], at('22:00'))).toBe(PLAN_ID); // later the same day
  });

  it('waits for a late bus: the monitor’s forecast arrival, not the timetable’s', () => {
    const late = alerted({
      monitor: monitorOf({
        phase: 'LEAVE_SENT',
        forecast: {
          primary: {
            trip_id: '2314125',
            departs_at: `${DATE}T13:48:00Z`,
            leave_at: `${DATE}T13:40:00Z`,
            door_arrival_at: `${DATE}T14:13:00Z`,
            problem: null,
            time_source: 'live',
            scheduled_reason: null,
          },
        },
      }),
    });
    expect(ask([late], at('14:06'))).toBeNull();
    expect(ask([late], at('14:13'))).toBe(PLAN_ID);
  });

  it('asks after a heads-up alone, and after the monitor finished (DONE)', () => {
    const headsUp = outbound({ state: 'HEADS_UP_SENT', monitor: monitorOf() });
    expect(ask([headsUp], at('14:10'))).toBe(PLAN_ID);
    const done = outbound({ state: 'DONE', monitor: monitorOf({ phase: 'DONE' }) });
    expect(ask([done], at('14:10'))).toBe(PLAN_ID);
  });

  it('asks after a cancellation left no bus (EXPIRED), once the class target has passed', () => {
    const expired = outbound({
      state: 'EXPIRED',
      monitor: monitorOf({ phase: 'EXPIRED' }),
    });
    expect(ask([expired], at('14:10'))).toBeNull();
    expect(ask([expired], at('14:20'))).toBe(PLAN_ID);
  });

  it('never asks when no alert was sent', () => {
    expect(ask([outbound()], at('15:00'))).toBeNull(); // monitor never started
    expect(ask([outbound({ monitor: null })], at('15:00'))).toBeNull();
    const silent = outbound({
      state: 'MONITORING',
      monitor: monitorOf({ phase: 'MONITORING', told: null }),
    });
    expect(ask([silent], at('15:00'))).toBeNull();
  });

  it('never asks about a skipped or no-route commute', () => {
    expect(ask([alerted({ state: 'SKIPPED' })], at('15:00'))).toBeNull();
    expect(ask([alerted({ state: 'NO_ROUTE', primary: null })], at('15:00'))).toBeNull();
  });

  it('never asks about a trip home (no alerts are sent for it)', () => {
    // After tonight's last bus home (04:45Z), when a trip home is over.
    const afterLastBus = Date.parse('2026-11-27T05:30:00Z');
    expect(ask([returnTrip({ monitor: monitorOf() })], afterLastBus)).toBeNull();
    expect(ask([returnTrip()], afterLastBus)).toBeNull();
  });

  it('does not ask again about a plan answered or dismissed on this phone', () => {
    expect(ask([alerted()], at('15:00'), new Set([PLAN_ID]))).toBeNull();
    expect(ask([alerted()], at('15:00'), new Set([RETURN_ID]))).toBe(PLAN_ID);
  });

  it('shows nothing until the phone’s memory is read', () => {
    expect(feedbackCommute(todayResponse([alerted()]), null, at('15:00'))).toBeNull();
  });

  it('nothing to ask on an empty day', () => {
    expect(ask([], at('15:00'))).toBeNull();
  });

  it('of two finished trips asks about the later; then the earlier once that is answered', () => {
    const shift = (iso: string) => new Date(Date.parse(iso) + 4 * 3600_000).toISOString();
    const option = {
      ...primary,
      leave_at: shift(primary.leave_at),
      door_arrival_at: shift(primary.door_arrival_at),
      legs: primary.legs.map((l) => ({
        ...l,
        depart_at: shift(l.depart_at),
        arrive_at: shift(l.arrive_at),
      })),
    };
    const afternoon = outbound({
      id: LATER_ID,
      state: 'LEAVE_SENT',
      target_at: shift(`${DATE}T14:20:00Z`),
      primary: option,
      monitor: monitorOf({
        phase: 'LEAVE_SENT',
        primary: option,
        backup: null,
        forecast: {
          primary: {
            trip_id: '2314125',
            departs_at: shift(`${DATE}T13:40:00Z`),
            leave_at: option.leave_at,
            door_arrival_at: option.door_arrival_at,
            problem: null,
            time_source: 'scheduled',
            scheduled_reason: 'no_live_data',
          },
          backup: null,
        },
      }),
    });
    // Morning over, afternoon not yet: the morning.
    expect(ask([alerted(), afternoon], at('15:00'))).toBe(PLAN_ID);
    // Both over: the latest first, then the morning.
    expect(ask([alerted(), afternoon], at('19:00'))).toBe(LATER_ID);
    expect(ask([alerted(), afternoon], at('19:00'), new Set([LATER_ID]))).toBe(PLAN_ID);
  });
});

describe('VERDICTS', () => {
  it('are the four answers of §2.4 item 12, "right" first', () => {
    expect(VERDICTS).toEqual(['right', 'bus_late', 'bus_full', 'bus_never_came']);
  });
});

describe('afterFailure', () => {
  it('stops asking about a plan the server no longer has (404)', () => {
    expect(afterFailure(new ApiClientError('http', 'not_found', 'Plan not found', 404))).toBe(
      'forget',
    );
  });

  it('offers a retry for anything else', () => {
    expect(afterFailure(new ApiClientError('network', 'network', 'offline'))).toBe('retry');
    expect(afterFailure(new ApiClientError('timeout', 'timeout', 'slow'))).toBe('retry');
    expect(afterFailure(new ApiClientError('http', 'rate_limited', 'slow down', 429))).toBe(
      'retry',
    );
    expect(afterFailure(new ApiClientError('http', 'internal', 'oops', 500))).toBe('retry');
    expect(afterFailure(new Error('boom'))).toBe('retry');
  });
});

describe('remembered plans', () => {
  it('adds a plan once, newest last, and keeps only the latest', () => {
    expect(rememberPlan(['a', 'b'], 'a')).toEqual(['b', 'a']);
    const many = Array.from({ length: REMEMBERED_PLANS }, (_, i) => `p${String(i)}`);
    const next = rememberPlan(many, 'new');
    expect(next).toHaveLength(REMEMBERED_PLANS);
    expect(next[0]).toBe('p1');
    expect(next.at(-1)).toBe('new');
  });

  it('stays under the keystore’s 2 kB value size when full of plan IDs', () => {
    const full = Array.from({ length: REMEMBERED_PLANS + 5 }, () => PLAN_ID).map(
      (id, i) => `${id.slice(0, -2)}${String(i).padStart(2, '0')}`,
    );
    const list = full.reduce<string[]>((l, id) => rememberPlan(l, id), []);
    expect(JSON.stringify(list).length).toBeLessThan(2048);
  });

  it('reads anything unexpected as nothing remembered', () => {
    expect(parseRemembered(null)).toEqual([]);
    expect(parseRemembered('not json')).toEqual([]);
    expect(parseRemembered('{"a":1}')).toEqual([]);
    expect(parseRemembered('[1,2]')).toEqual([]);
    expect(parseRemembered(JSON.stringify([PLAN_ID]))).toEqual([PLAN_ID]);
  });
});

describe('createFeedbackMemory', () => {
  it('is unknown until read, then holds what was stored', async () => {
    const memory = createFeedbackMemory(memoryFeedbackStorage(JSON.stringify([PLAN_ID])));
    expect(memory.store.getState().handled).toBeNull();
    await memory.load();
    expect([...(memory.store.getState().handled ?? [])]).toEqual([PLAN_ID]);
  });

  it('remembers a plan at once and saves it with the earlier ones', async () => {
    const storage = memoryFeedbackStorage(JSON.stringify([RETURN_ID]));
    const memory = createFeedbackMemory(storage);
    await memory.load();
    await memory.remember(PLAN_ID);
    expect(memory.store.getState().handled?.has(PLAN_ID)).toBe(true);
    expect(parseRemembered(storage.saved)).toEqual([RETURN_ID, PLAN_ID]);
    // A fresh launch reads it back.
    const again = createFeedbackMemory(storage);
    await again.load();
    expect(again.store.getState().handled?.has(PLAN_ID)).toBe(true);
  });

  it('a failed read keeps the card hidden (never nag), and reads only once', async () => {
    let reads = 0;
    const memory = createFeedbackMemory({
      read: () => {
        reads += 1;
        return Promise.reject(new Error('keystore'));
      },
      write: () => Promise.resolve(),
      clear: () => Promise.resolve(),
    });
    await memory.load();
    await memory.load();
    expect(memory.store.getState().handled).toBeNull();
    expect(reads).toBe(1);
  });

  it('"Delete my data" forgets every plan, on the phone and in memory (§9)', async () => {
    const storage = memoryFeedbackStorage(JSON.stringify([RETURN_ID]));
    const memory = createFeedbackMemory(storage);
    await memory.load();
    await memory.remember(PLAN_ID);
    await memory.clear();
    expect(storage.saved).toBeNull();
    expect(memory.store.getState().handled?.size).toBe(0);
    // A plan remembered afterwards is saved alone, without the deleted ones.
    await memory.remember(LATER_ID);
    expect(parseRemembered(storage.saved)).toEqual([LATER_ID]);
  });

  it('a failed write still hides the plan for this session', async () => {
    const memory = createFeedbackMemory({
      read: () => Promise.resolve(null),
      write: () => Promise.reject(new Error('keystore')),
      clear: () => Promise.resolve(),
    });
    await memory.load();
    await expect(memory.remember(PLAN_ID)).rejects.toThrow('keystore');
    expect(memory.store.getState().handled?.has(PLAN_ID)).toBe(true);
  });
});
