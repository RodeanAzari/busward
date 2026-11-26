import { describe, expect, it } from 'vitest';
import {
  campusBlocks,
  itemsOn,
  type AcademicCalendar,
  type DayOverrides,
  type ScheduleItem,
} from './day.ts';

const date = (s: string) => Temporal.PlainDate.from(s);
const hm = (h: number, m = 0) => (h * 60 + m) * 60;

// A stand-in calendar: the real 2026–27 dates are waiting on founders (H6). Shapes and rules
// are what is tested here, not the dates.
const calendar: AcademicCalendar = {
  terms: [{ start: date('2026-09-08'), end: date('2026-12-22') }],
  closures: [
    { start: date('2026-10-12'), end: date('2026-10-12'), reason: 'holiday' },
    { start: date('2026-11-02'), end: date('2026-11-08'), reason: 'reading_week' },
  ],
};
const none: DayOverrides = { skips: [], pausedUntil: null };

function item(id: string, over: Partial<ScheduleItem> = {}): ScheduleItem {
  return {
    id,
    buildingCode: 'NS',
    weekdays: [1, 3], // Monday, Wednesday
    startSecs: hm(9, 30),
    endSecs: hm(10, 20),
    firstDate: date('2026-09-08'),
    lastDate: date('2026-12-08'),
    intervalWeeks: 1,
    exdates: [],
    kind: 'class',
    ...over,
  };
}
const ids = (items: readonly ScheduleItem[]) => items.map((i) => i.id);

describe('itemsOn', () => {
  const lecture = item('lec');

  it('returns an item on its weekdays only (ISO: Monday 1 … Sunday 7)', () => {
    expect(ids(itemsOn(date('2026-11-30'), [lecture], calendar, none))).toEqual(['lec']); // Mon
    expect(ids(itemsOn(date('2026-12-01'), [lecture], calendar, none))).toEqual([]); // Tue
    expect(ids(itemsOn(date('2026-12-02'), [lecture], calendar, none))).toEqual(['lec']); // Wed
    const sunday = item('sun', { weekdays: [7] });
    expect(ids(itemsOn(date('2026-12-06'), [sunday], calendar, none))).toEqual(['sun']);
  });

  it('includes the first and last dates and nothing outside them', () => {
    const it2 = item('x', { firstDate: date('2026-11-30'), lastDate: date('2026-12-07') });
    expect(ids(itemsOn(date('2026-11-30'), [it2], calendar, none))).toEqual(['x']);
    expect(ids(itemsOn(date('2026-12-07'), [it2], calendar, none))).toEqual(['x']);
    expect(ids(itemsOn(date('2026-11-25'), [it2], calendar, none))).toEqual([]);
    expect(ids(itemsOn(date('2026-12-09'), [it2], calendar, none))).toEqual([]);
  });

  it('drops exception dates', () => {
    const x = item('x', { exdates: [date('2026-12-02')] });
    expect(ids(itemsOn(date('2026-12-02'), [x], calendar, none))).toEqual([]);
    expect(ids(itemsOn(date('2026-11-30'), [x], calendar, none))).toEqual(['x']);
  });

  it('repeats every N weeks counted from the week of the first date', () => {
    // Every second week, Monday and Thursday, first date Thursday 2026-11-19.
    const lab = item('lab', { weekdays: [1, 4], intervalWeeks: 2, firstDate: date('2026-11-19') });
    expect(ids(itemsOn(date('2026-11-19'), [lab], calendar, none))).toEqual(['lab']); // week 0
    expect(ids(itemsOn(date('2026-11-23'), [lab], calendar, none))).toEqual([]); // week 1
    expect(ids(itemsOn(date('2026-11-26'), [lab], calendar, none))).toEqual([]); // week 1
    expect(ids(itemsOn(date('2026-11-30'), [lab], calendar, none))).toEqual(['lab']); // week 2
    expect(ids(itemsOn(date('2026-12-03'), [lab], calendar, none))).toEqual(['lab']); // week 2
  });

  it('drops everything on a holiday and in reading week', () => {
    expect(itemsOn(date('2026-10-12'), [lecture], calendar, none)).toEqual([]);
    expect(itemsOn(date('2026-11-02'), [lecture], calendar, none)).toEqual([]);
    expect(itemsOn(date('2026-11-04'), [lecture], calendar, none)).toEqual([]);
    expect(ids(itemsOn(date('2026-11-09'), [lecture], calendar, none))).toEqual(['lec']);
  });

  it('drops everything outside every term', () => {
    const allYear = item('x', { lastDate: date('2027-04-30') });
    expect(itemsOn(date('2026-12-23'), [allYear], { ...calendar, terms: [] }, none)).toEqual([]);
    expect(itemsOn(date('2026-12-28'), [allYear], calendar, none)).toEqual([]);
  });

  it('drops a skipped day, or one skipped item', () => {
    const lab = item('lab', { startSecs: hm(13), endSecs: hm(15) });
    const skipDay: DayOverrides = {
      skips: [{ date: date('2026-11-30'), itemId: null }],
      pausedUntil: null,
    };
    const skipLab: DayOverrides = {
      skips: [{ date: date('2026-11-30'), itemId: 'lab' }],
      pausedUntil: null,
    };
    expect(itemsOn(date('2026-11-30'), [lecture, lab], calendar, skipDay)).toEqual([]);
    expect(ids(itemsOn(date('2026-11-30'), [lecture, lab], calendar, skipLab))).toEqual(['lec']);
    expect(ids(itemsOn(date('2026-12-02'), [lecture, lab], calendar, skipLab))).toEqual([
      'lec',
      'lab',
    ]);
  });

  it('pauses until the given date, which is the first day alerts resume', () => {
    const paused: DayOverrides = { skips: [], pausedUntil: date('2026-12-02') };
    expect(itemsOn(date('2026-11-30'), [lecture], calendar, paused)).toEqual([]);
    expect(ids(itemsOn(date('2026-12-02'), [lecture], calendar, paused))).toEqual(['lec']);
  });

  it('sorts by start time', () => {
    const late = item('late', { startSecs: hm(14), endSecs: hm(15) });
    const early = item('early', { startSecs: hm(8, 30), endSecs: hm(9, 20) });
    expect(ids(itemsOn(date('2026-11-30'), [late, lecture, early], calendar, none))).toEqual([
      'early',
      'lec',
      'late',
    ]);
  });
});

describe('campusBlocks (§5.2 step 2, home_gap_min 180)', () => {
  const at = (id: string, start: number, end: number) =>
    item(id, { startSecs: start, endSecs: end });

  it('keeps back-to-back classes in one block: one commute there, one home', () => {
    const blocks = campusBlocks(
      [at('a', hm(9, 30), hm(10, 20)), at('b', hm(10, 30), hm(11, 20))],
      180,
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.first.id).toBe('a');
    expect(blocks[0]?.last.id).toBe('b');
  });

  it('splits at a gap of exactly 180 min and keeps 179 min together', () => {
    const three = campusBlocks(
      [at('a', hm(9, 30), hm(10, 20)), at('b', hm(13, 20), hm(14, 10))],
      180,
    );
    expect(three.map((b) => [b.first.id, b.last.id])).toEqual([
      ['a', 'a'],
      ['b', 'b'],
    ]);
    const almost = campusBlocks(
      [at('a', hm(9, 30), hm(10, 20)), at('b', hm(13, 19), hm(14, 10))],
      180,
    );
    expect(almost).toHaveLength(1);
  });

  it('measures the gap from the latest end so far, and returns after the latest end', () => {
    // a ends 12:00; b (10:00–10:50) sits inside it; c at 14:30 is 150 min after 12:00.
    const blocks = campusBlocks(
      [at('a', hm(9), hm(12)), at('b', hm(10), hm(10, 50)), at('c', hm(14, 30), hm(15))],
      180,
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.last.id).toBe('c');
    const overlap = campusBlocks([at('a', hm(9), hm(12)), at('b', hm(10), hm(10, 50))], 180);
    expect(overlap[0]?.last.id).toBe('a');
  });

  it('sorts unsorted input and returns nothing for no items', () => {
    const blocks = campusBlocks([at('pm', hm(16), hm(17)), at('am', hm(8, 30), hm(9, 20))], 180);
    expect(blocks.map((b) => b.first.id)).toEqual(['am', 'pm']);
    expect(campusBlocks([], 180)).toEqual([]);
  });
});
