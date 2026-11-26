import { describe, expect, it } from 'vitest';
import {
  campusBlocks as serverBlocks,
  itemsOn as serverItemsOn,
  type ScheduleItem as ServerItem,
} from '../../../../packages/gtfs/src/day';
import { ScheduleItem, SkipRequest } from '../../../../packages/shared/src/api';
import {
  campusBlocks,
  currentItems,
  dayTabs,
  daySkipped,
  initialDay,
  itemsOnWeekday,
  nextDateOn,
  nextOccurrence,
  occursOn,
  skipClassRequest,
  skipDayRequest,
  skipFor,
  weekdayOf,
} from './week';

let n = 0;
function item(fields: Partial<ScheduleItem> = {}): ScheduleItem {
  n += 1;
  return ScheduleItem.parse({
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    label: `C${String(n)}`,
    building_code: 'MC',
    weekdays: [2],
    start_secs: 9 * 3600,
    end_secs: 10 * 3600,
    first_date: '2026-09-08',
    last_date: '2026-12-08',
    ...fields,
  });
}

const H = 3600;

describe('weekdayOf / nextDateOn', () => {
  it('knows the ISO weekday of real dates', () => {
    expect(weekdayOf('2026-11-26')).toBe(4); // Thursday
    expect(weekdayOf('2026-11-29')).toBe(7); // Sunday is 7, not 0
    expect(weekdayOf('2026-11-30')).toBe(1);
    expect(weekdayOf('2028-02-29')).toBe(2); // leap day
  });

  it('counts today as the next date on its own weekday, and wraps the week', () => {
    expect(nextDateOn('2026-11-26', 4)).toBe('2026-11-26');
    expect(nextDateOn('2026-11-26', 5)).toBe('2026-11-27');
    expect(nextDateOn('2026-11-26', 3)).toBe('2026-12-02');
    expect(nextDateOn('2026-12-30', 1)).toBe('2027-01-04'); // across the year
  });

  it('rejects text that is not a date', () => {
    expect(() => weekdayOf('2027-02-29')).toThrow();
  });
});

describe('occursOn matches the server planner (packages/gtfs day.ts)', () => {
  // The screen must say what the alerts will do, so compare with the planner itself on every
  // date across a term for a spread of recurrences.
  const all = {
    terms: [
      { start: Temporal.PlainDate.from('2026-01-01'), end: Temporal.PlainDate.from('2028-01-01') },
    ],
    closures: [],
  };
  const none = { skips: [], pausedUntil: null };
  const toServer = (i: ScheduleItem): ServerItem => ({
    id: i.id,
    buildingCode: i.building_code,
    weekdays: i.weekdays,
    startSecs: i.start_secs,
    endSecs: i.end_secs,
    firstDate: Temporal.PlainDate.from(i.first_date),
    lastDate: Temporal.PlainDate.from(i.last_date),
    intervalWeeks: i.interval_weeks,
    exdates: i.exdates.map((d) => Temporal.PlainDate.from(d)),
    kind: i.kind,
  });
  const cases = [
    item({ weekdays: [1, 3, 5] }),
    item({ weekdays: [2, 4], interval_weeks: 2, first_date: '2026-09-10' }), // starts on a Thursday
    item({ weekdays: [3], interval_weeks: 3, exdates: ['2026-10-14', '2026-11-04'] }),
    item({ weekdays: [6, 7], first_date: '2026-10-31', last_date: '2026-11-15' }),
    item({ weekdays: [1], interval_weeks: 4, first_date: '2026-12-27', last_date: '2027-03-01' }), // Sunday start
  ];

  it('agrees on every date from August to April', () => {
    for (const cls of cases) {
      for (
        let d = Temporal.PlainDate.from('2026-08-01');
        Temporal.PlainDate.compare(d, Temporal.PlainDate.from('2027-04-30')) <= 0;
        d = d.add({ days: 1 })
      ) {
        const server = serverItemsOn(d, [toServer(cls)], all, none).length === 1;
        expect(occursOn(cls, d.toString()), `${cls.label} on ${d.toString()}`).toBe(server);
      }
    }
  });

  it('agrees on campus blocks, including a class inside a longer one and a gap equal to the limit', () => {
    const day = [
      item({ start_secs: 9 * H, end_secs: 12 * H }),
      item({ start_secs: 10 * H, end_secs: 11 * H }), // inside the first
      item({ start_secs: 14 * H, end_secs: 15 * H }), // 2 h after 12:00: same block at 180
      item({ start_secs: 18 * H, end_secs: 19 * H }), // exactly 3 h after 15:00: new block
      item({ start_secs: 21 * H, end_secs: 22 * H }),
    ];
    for (const gap of [30, 120, 180, 240, 720]) {
      const ours = campusBlocks(day, gap).map((b) => b.items.map((i) => i.id));
      const theirs = serverBlocks(day.map(toServer), gap).map((b) => b.items.map((i) => i.id));
      expect(ours, `gap ${String(gap)}`).toEqual(theirs);
    }
    expect(campusBlocks(day, 180).map((b) => b.items.length)).toEqual([3, 2]);
  });
});

describe('campusBlocks', () => {
  it('gives each block the latest end, not the end of its last-starting class', () => {
    const blocks = campusBlocks(
      [
        item({ start_secs: 9 * H, end_secs: 12 * H }),
        item({ start_secs: 10 * H, end_secs: 11 * H }),
      ],
      180,
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.endSecs).toBe(12 * H);
  });

  it('is empty for no classes', () => {
    expect(campusBlocks([], 180)).toEqual([]);
  });
});

describe('nextOccurrence ("skip this class this week")', () => {
  it('is the next meeting on that weekday, today included', () => {
    const tue = item({ weekdays: [2, 4] });
    expect(nextOccurrence(tue, 2, '2026-11-24')).toBe('2026-11-24');
    expect(nextOccurrence(tue, 2, '2026-11-25')).toBe('2026-12-01');
    expect(nextOccurrence(tue, 4, '2026-11-24')).toBe('2026-11-26');
  });

  it('skips excluded dates and off weeks', () => {
    const cls = item({ weekdays: [2], exdates: ['2026-12-01'] });
    expect(nextOccurrence(cls, 2, '2026-11-25')).toBe('2026-12-08');
    const fortnightly = item({ weekdays: [2], interval_weeks: 2, first_date: '2026-09-08' });
    expect(nextOccurrence(fortnightly, 2, '2026-11-25')).toBe('2026-12-01');
    expect(nextOccurrence(fortnightly, 2, '2026-11-17')).toBe('2026-11-17'); // an on week
    expect(nextOccurrence(fortnightly, 2, '2026-11-18')).toBe('2026-12-01'); // 11-24 is off
  });

  it('waits for a class that has not started, and is null once it has ended or on another day', () => {
    const later = item({ weekdays: [2], first_date: '2027-01-05', last_date: '2027-04-06' });
    expect(nextOccurrence(later, 2, '2026-11-25')).toBe('2027-01-05');
    expect(nextOccurrence(item({ weekdays: [2] }), 2, '2026-12-09')).toBeNull();
    expect(nextOccurrence(item({ weekdays: [2] }), 2, '2026-12-08')).toBe('2026-12-08'); // last day
    expect(nextOccurrence(item({ weekdays: [2] }), 3, '2026-11-25')).toBeNull();
  });
});

describe('the week view', () => {
  it('keeps classes until their last date has passed', () => {
    const ended = item({ last_date: '2026-11-24' });
    const lastToday = item({ last_date: '2026-11-25' });
    expect(currentItems([ended, lastToday], '2026-11-25')).toEqual([lastToday]);
  });

  it('lists a weekday by start time', () => {
    const late = item({ weekdays: [1, 2], start_secs: 14 * H, end_secs: 15 * H });
    const early = item({ weekdays: [2], start_secs: 8 * H, end_secs: 9 * H });
    expect(itemsOnWeekday([late, early], 2)).toEqual([early, late]);
    expect(itemsOnWeekday([late, early], 1)).toEqual([late]);
  });

  it('always offers Monday to Friday, and the weekend only when a class meets then', () => {
    const tabs = dayTabs([item({ weekdays: [2, 4] }), item({ weekdays: [2] })]);
    expect(tabs).toEqual([
      { weekday: 1, count: 0 },
      { weekday: 2, count: 2 },
      { weekday: 3, count: 0 },
      { weekday: 4, count: 1 },
      { weekday: 5, count: 0 },
    ]);
    expect(dayTabs([item({ weekdays: [7] })]).map((t) => t.weekday)).toEqual([1, 2, 3, 4, 5, 7]);
  });

  it('opens on today when it has a tab, else Monday', () => {
    const tabs = dayTabs([]);
    expect(initialDay(tabs, '2026-11-26')).toBe(4);
    expect(initialDay(tabs, '2026-11-28')).toBe(1); // Saturday, no Saturday classes
  });
});

describe('skips', () => {
  const id = '00000000-0000-4000-8000-0000000000aa';

  it('builds requests the server accepts', () => {
    expect(SkipRequest.parse(skipClassRequest(id, '2026-12-01'))).toEqual({
      date: '2026-12-01',
      item_id: id,
    });
    expect(SkipRequest.parse(skipDayRequest('2026-12-01'))).toEqual({
      date: '2026-12-01',
      item_id: null,
    });
  });

  it('finds the class skip first, then a whole-day skip, only on the same date', () => {
    const skips = [
      { date: '2026-12-01', item_id: id },
      { date: '2026-12-01', item_id: null },
      { date: '2026-12-02', item_id: null },
    ];
    expect(skipFor(skips, id, '2026-12-01')).toBe('class');
    expect(skipFor(skips, 'other', '2026-12-01')).toBe('day');
    expect(skipFor(skips, id, '2026-12-03')).toBeNull();
    expect(skipFor([{ date: '2026-12-08', item_id: id }], id, '2026-12-01')).toBeNull();
    expect(daySkipped(skips, '2026-12-02')).toBe(true);
    expect(daySkipped([{ date: '2026-12-02', item_id: id }], '2026-12-02')).toBe(false);
  });
});
