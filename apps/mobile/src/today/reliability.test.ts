import { describe, expect, it } from 'vitest';
import { strings } from '../strings';
import {
  at,
  backup,
  item,
  monitorOf,
  outbound,
  primary,
  returnNext,
  returnTrip,
  transfer,
} from './fixtures';
import { earlierBusText, howOften, reliabilityCard, reliabilityNote } from './reliability';
import { viewCommute, type Commute } from './view-model';

const withFigure = (o: typeof primary, late_share = 0.2) => ({
  ...o,
  legs: o.legs.map((l, i) => (i === 0 ? { ...l, reliability: { late_share, weekdays: 14 } } : l)),
});
const view = (c: Commute, now = '13:00') => viewCommute(c, [item], at(now));

describe('howOften (the cut-offs in DECISIONS 2026-12-24)', () => {
  it.each([
    [0, 'rarely'],
    [0.049, 'rarely'],
    [0.05, 'oneInTen'],
    [0.149, 'oneInTen'],
    [0.15, 'oneInFive'],
    [0.259, 'oneInFive'],
    [0.26, 'oneInThree'],
    [0.419, 'oneInThree'],
    [0.42, 'half'],
    [0.599, 'half'],
    [0.6, 'most'],
    [1, 'most'],
  ] as const)('%d is "%s"', (share, words) => {
    expect(howOften(share)).toBe(words);
  });

  it('never shows a percentage or an unfilled placeholder on a row', () => {
    for (const text of Object.values(strings.reliability.row)) expect(text).not.toMatch(/[%{}]/);
  });
});

describe('reliabilityNote', () => {
  it('says nothing without a figure, or from a server that sends none', () => {
    expect(reliabilityNote(null)).toBeNull();
    expect(reliabilityNote(undefined)).toBeNull();
    expect(reliabilityNote({ late_share: 0.2, weekdays: 14 })).toBe(
      'Over 5 min late about 1 time in 5',
    );
  });
});

describe('reliabilityCard', () => {
  it('names the route and what it is based on', () => {
    expect(reliabilityCard(view(outbound({ primary: withFigure(primary) })))).toEqual({
      text: 'Route 2 is over 5 min late about 1 time in 5 at this hour.',
      basis: 'At your stop, on 14 recent weekdays',
    });
  });

  it('is about the first bus of a transfer trip', () => {
    const c = outbound({ primary: withFigure(transfer) });
    expect(reliabilityCard(view(c))?.text).toMatch(/^Route 13 /);
  });

  it("follows the monitor's bus, not the plan's, after a switch", () => {
    const c = outbound({
      primary: withFigure(primary, 0.9),
      monitor: monitorOf({ primary: withFigure(backup, 0.01), backup: null }),
    });
    expect(reliabilityCard(view(c))?.text).toBe('Route 2 is rarely over 5 min late at this hour.');
  });

  it('is shown for the next bus home', () => {
    const [first, second] = returnNext;
    if (first === undefined || second === undefined) throw new Error('fixture');
    const c = returnTrip({ next: [first, withFigure(second)] });
    expect(reliabilityCard(view(c, '15:31'))).toBeNull();
    expect(reliabilityCard(view(c, '15:40'))).not.toBeNull(); // the first has gone
  });

  it('is left out without a figure', () => {
    expect(reliabilityCard(view(outbound()))).toBeNull();
  });
});

describe('earlierBusText', () => {
  /** Leave 8:17 for the 8:25; the planned bus is the 8:40. */
  const safe = {
    ...primary,
    leave_at: '2026-11-26T13:17:00Z',
    legs: primary.legs.map((l) => ({
      ...l,
      trip_id: '2314124',
      depart_at: '2026-11-26T13:25:00Z',
    })),
  };
  const risky = (over: Partial<Commute> = {}) => outbound({ safe, often_late: true, ...over });

  it('offers the earlier bus in timetable times', () => {
    const text = earlierBusText(view(risky()));
    expect(text).toContain('The 8:25 gets there earlier: leave at 8:17 (timetable times)');
  });

  it('only while there is still time to leave for it', () => {
    expect(earlierBusText(view(risky(), '13:16'))).not.toBeNull();
    expect(earlierBusText(view(risky(), '13:17'))).toBeNull();
  });

  it('leaves earlier by the walking time added for the weather', () => {
    const c = risky({ weather: { precip: 'snow', extra_min: 3 } });
    expect(earlierBusText(view(c))).toContain('leave at 8:14');
    expect(earlierBusText(view(c, '13:15'))).toBeNull();
  });

  it('says nothing unless the server says the planned bus is often late for class', () => {
    expect(earlierBusText(view(risky({ often_late: false })))).toBeNull();
    expect(earlierBusText(view(outbound({ safe })))).toBeNull();
    expect(earlierBusText(view(risky({ safe: null })))).toBeNull();
  });

  it('says nothing for a skipped trip', () => {
    expect(earlierBusText(view(risky({ state: 'SKIPPED' })))).toBeNull();
  });
});
