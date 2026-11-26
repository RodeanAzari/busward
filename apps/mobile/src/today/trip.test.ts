import { describe, expect, it } from 'vitest';
import { ApiClientError } from '../api/errors';
import { at, CAMPUS, HOME, item, outbound, returnTrip, transfer, TRANSFER } from './fixtures';
import { missedErrorMessage, skipErrorMessage } from './messages';
import { departShown, leaveAtShown, liveWords, missedHeadline, tripTimeline } from './trip';
import { viewCommute } from './view-model';

const names: Record<string, string> = {
  [HOME]: 'Adelaide at Osgoode',
  [CAMPUS]: 'Western at Natural Sciences',
  [TRANSFER]: 'Richmond at Dundas',
};
const stopName = (id: string) => names[id];
const scheduled = { kind: 'scheduled' } as const;
const late3 = { kind: 'live', delaySecs: 180 } as const;

describe('tripTimeline', () => {
  const view = viewCommute(outbound(), [item], at('13:00'));
  const option = view.option;
  if (option === null) throw new Error('fixture has no option');

  it('scheduled: leave, board, get off, arrive, with the class timing', () => {
    expect(tripTimeline(view, option, scheduled, stopName)).toEqual([
      { time: '8:32', title: 'Leave home', detail: 'Walk to Adelaide at Osgoode', kind: 'walk' },
      {
        time: '8:40',
        title: 'Board Route 2',
        detail: 'Adelaide at Osgoode · Scheduled · no live data',
        kind: 'bus',
      },
      { time: '9:01', title: 'Get off at Western at Natural Sciences', kind: 'bus' },
      { time: '9:05', title: 'Arrive at NS', detail: '25 min before class', kind: 'walk' },
    ]);
  });

  it('live and late: leave and board move by the delay; later rows say they are timetabled', () => {
    const rows = tripTimeline(view, option, late3, stopName);
    expect(rows.map((r) => r.time)).toEqual(['8:35', '8:43', '9:01', '9:05']);
    expect(rows[1]?.detail).toBe('Adelaide at Osgoode · Live · 3 min late');
    expect(rows[2]?.detail).toBe('timetable time');
    expect(rows[3]?.detail).toBe('25 min before class · timetable time');
  });

  it('an early bus moves the leave time earlier (§5.3)', () => {
    const early = { kind: 'live', delaySecs: -240 } as const;
    expect(leaveAtShown(option, early)).toBe('2026-11-26T13:28:00.000Z');
    expect(departShown(option, early)).toBe('2026-11-26T13:36:00.000Z');
  });

  it('a cancelled bus keeps its timetabled time and says cancelled', () => {
    const rows = tripTimeline(view, option, { kind: 'cancelled' }, stopName);
    expect(rows[1]).toMatchObject({ time: '8:40', detail: 'Adelaide at Osgoode · Cancelled' });
  });

  it('a transfer trip has both buses; only the first can be live', () => {
    const v = viewCommute(outbound({ primary: transfer }), [item], at('13:00'));
    const rows = tripTimeline(v, transfer, late3, stopName);
    expect(rows.map((r) => r.title)).toEqual([
      'Leave home',
      'Board Route 13',
      'Get off at Richmond at Dundas',
      'Board Route 6',
      'Get off at Western at Natural Sciences',
      'Arrive at NS',
    ]);
    expect(rows[3]).toMatchObject({ time: '9:08', detail: 'Richmond at Dundas · timetable time' });
  });

  it('unknown stops and a missing class still read sensibly', () => {
    const v = viewCommute(outbound(), [], at('13:00'));
    const rows = tripTimeline(v, option, scheduled, () => undefined);
    expect(rows[0]?.detail).toBe('Walk to your stop');
    expect(rows[3]).toEqual({ time: '9:05', title: 'Arrive', kind: 'walk' });
  });

  it('a trip home leaves class and ends at home', () => {
    const v = viewCommute(returnTrip(), [item], at('15:00'));
    if (v.option === null) throw new Error('no bus home');
    const rows = tripTimeline(v, v.option, scheduled, stopName);
    expect(rows[0]?.title).toBe('Leave class');
    expect(rows.at(-1)).toEqual({ time: '11:05', title: 'Home', kind: 'walk' });
  });
});

describe('liveWords', () => {
  it('always words', () => {
    expect(liveWords({ kind: 'skipped' })).toBe('Not stopping here');
    expect(liveWords({ kind: 'cancelled' })).toBe('Cancelled');
    expect(liveWords(scheduled)).toBe('Scheduled · no live data');
  });
});

describe('missedHeadline', () => {
  it('names the bus now planned and how it lands against class', () => {
    const v = viewCommute(outbound({ state: 'REPLANNED' }), [item], at('13:41'));
    expect(missedHeadline(v)).toEqual({
      title: 'No problem. Take the 8:40.',
      detail: '25 min before class',
    });
  });

  it('a late re-plan says how late, not "before class"', () => {
    const late = { ...transfer, door_arrival_at: '2026-11-26T14:36:00Z' };
    const v = viewCommute(outbound({ primary: late }), [item], at('13:41'));
    expect(missedHeadline(v).detail).toBe('6 min late for class');
  });

  it('when no bus is left, says so, with the walk if the plan has one', () => {
    const v = viewCommute(
      outbound({ state: 'EXPIRED', walk_instead_minutes: 24 }),
      [item],
      at('13:50'),
    );
    expect(missedHeadline(v)).toEqual({
      title: 'No bus gets you there in time now.',
      detail: 'Walking takes about 24 min door to door.',
    });
  });
});

describe('error messages', () => {
  const http = (code: string, status: number) => new ApiClientError('http', code, code, status);
  it('skip', () => {
    expect(skipErrorMessage(http('too_late', 409))).toMatch(/already started/);
    expect(skipErrorMessage(new ApiClientError('timeout', 'timeout', 't'))).toMatch(/reach/);
    expect(skipErrorMessage(http('internal', 500))).toMatch(/not skipped/);
  });
  it('I missed it', () => {
    expect(missedErrorMessage(http('plan_changed', 409))).toMatch(/just changed/);
    expect(missedErrorMessage(http('monitor_unavailable', 503))).toMatch(/not running/);
    expect(missedErrorMessage(new ApiClientError('network', 'network', 'n'))).toMatch(/reach/);
    expect(missedErrorMessage(new Error('x'))).toBe('Something went wrong. Try again.');
  });
});
