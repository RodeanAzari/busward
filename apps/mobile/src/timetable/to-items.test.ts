import { readFileSync } from 'node:fs';
import { loadAcademicCalendar, loadBuildings } from '@busward/campus';
import { parseAcademicCalendar } from '@busward/campus/calendar';
import { MAX_SCHEDULE_ITEMS, ScheduleItemInput, type ScheduleItem } from '@busward/shared';
import { describe, expect, it } from 'vitest';
import {
  parseDraftMySchedule,
  type ImportedClass,
  type TimetableResult,
} from './draft-my-schedule';
import {
  canSave,
  classLabel,
  groupRows,
  resolveBuilding,
  saveBlockers,
  setIncluded,
  toPreview,
  toRequest,
  withBuilding,
  type PreviewContext,
  type PreviewRow,
} from './to-items';

// Expected values come from the real page (data/fixtures/timetables, a founder's timetable),
// data/campus/buildings.json and the Registrar's dates in data/campus/academic-calendar.json
// (Fall 2026: Sep 9 to Dec 9; Winter 2027: Jan 4 to Apr 9).

const SAMPLE = readFileSync(
  new URL(
    '../../../../data/fixtures/timetables/draft-my-schedule-current-2026.htm',
    import.meta.url,
  ),
  'utf8',
);

type Parsed = Extract<TimetableResult, { ok: true }>;

function sample(): Parsed {
  const r = parseDraftMySchedule(SAMPLE);
  if (!r.ok) throw new Error('sample did not parse');
  return r;
}

const BUILDINGS = loadBuildings();
const CALENDAR = loadAcademicCalendar();

function ctx(over: Partial<PreviewContext> = {}): PreviewContext {
  return { buildings: BUILDINGS, calendar: CALENDAR, today: '2026-09-01', existing: [], ...over };
}

const t = (h: number, m = 0) => h * 3600 + m * 60;

function cls(over: Partial<ImportedClass> = {}): ImportedClass {
  return {
    subject: 'ECE',
    number: '2240A',
    component: 'LEC',
    section: '001',
    status: 'ENROLLED',
    weekdays: [4],
    startSecs: t(8, 30),
    endSecs: t(9, 30),
    building: 'SEB',
    room: '1059',
    session: 'fall',
    ...over,
  };
}

function one(c: Partial<ImportedClass>, over: Partial<PreviewContext> = {}, year = 2026) {
  const p = toPreview({ academicYear: year, classes: [cls(c)], skipped: [] }, ctx(over));
  const row = p.rows[0];
  if (row === undefined) throw new Error('no row');
  return row;
}

/** The class as the server would return it after saving this row. */
function saved(row: PreviewRow, id = '00000000-0000-4000-8000-000000000001'): ScheduleItem {
  return { ...ScheduleItemInput.parse(toRequest(row)), id };
}

describe('toPreview on the real sample', () => {
  const preview = toPreview(sample(), ctx());

  it('keeps all 32 in-person classes and the two online sections', () => {
    expect(preview.rows).toHaveLength(32);
    expect(preview.skipped.map((s) => s.reason)).toEqual(['online', 'online']);
    expect(preview.alreadySaved).toBe(0);
  });

  it('flags only the two labs with no room, and resolves every other printed code', () => {
    const flagged = preview.rows.filter((r) => r.flags.length > 0);
    expect(flagged.map((r) => [r.label, r.flags])).toEqual([
      ['ECE 2236B LAB', ['building_missing']],
      ['ECE 2277A LAB', ['building_missing']],
    ]);
    for (const r of preview.rows.filter((x) => x.flags.length === 0)) {
      expect(r.buildingCode, r.label).not.toBeNull();
    }
  });

  it('maps BGSB, as printed, to the B&GS building through its alias', () => {
    const tut = preview.rows.find((r) => r.label === 'ECE 2240A TUT');
    expect(tut).toMatchObject({ buildingCode: 'B&GS', printedBuilding: 'BGSB', room: '0165' });
  });

  it('dates fall classes to the fall term and winter classes to the winter term', () => {
    const fall = preview.rows.find((r) => r.label === 'ECE 2240A LEC');
    const winter = preview.rows.find((r) => r.label === 'ECE 2242B LEC');
    expect(fall).toMatchObject({ group: 'fall', firstDate: '2026-09-09', lastDate: '2026-12-09' });
    expect(winter).toMatchObject({
      group: 'winter',
      firstDate: '2027-01-04',
      lastDate: '2027-04-09',
    });
    expect(preview.terms).toEqual({ fall: 'Fall 2026', winter: 'Winter 2027' });
  });

  it('labels each row "<SUBJECT> <NUMBER> <COMPONENT>" with days, times and room as printed', () => {
    const lab = preview.rows.find((r) => r.label === 'COMPSCI 1027A LAB');
    expect(lab).toMatchObject({
      weekdays: [5],
      startSecs: t(9, 30),
      endSecs: t(10, 30),
      buildingCode: 'MC',
      room: '235',
    });
  });

  it('includes every row before the term starts, but cannot save until the labs have a building', () => {
    expect(preview.rows.every((r) => r.include)).toBe(true);
    expect(saveBlockers(preview.rows, 0)).toEqual({ needBuilding: 2, overLimit: 0 });
    expect(canSave(preview.rows, 0)).toBe(false);
  });

  it('every included row becomes a valid request once the labs have a building', () => {
    const rows = preview.rows.map((r) => (r.buildingCode === null ? withBuilding(r, 'SEB') : r));
    expect(canSave(rows, 0)).toBe(true);
    for (const r of rows) {
      const parsed = ScheduleItemInput.safeParse(toRequest(r));
      expect(parsed.success, r.label).toBe(true);
    }
    expect(toRequest(rows[0] as PreviewRow)).toEqual({
      label: 'COMPSCI 1027A LEC',
      building_code: 'WSC',
      room: '55',
      weekdays: [1],
      start_secs: t(15, 30),
      end_secs: t(17, 30),
      first_date: '2026-09-09',
      last_date: '2026-12-09',
      kind: 'class',
    });
  });

  it('on the Toronto date after the fall term, leaves fall classes out and winter ones in', () => {
    const later = toPreview(sample(), ctx({ today: '2026-12-10' }));
    const fall = later.rows.filter((r) => r.group === 'fall');
    const winter = later.rows.filter((r) => r.group === 'winter');
    expect(fall.length).toBe(15);
    expect(winter.length).toBe(17);
    expect(fall.every((r) => r.ended && !r.include)).toBe(true);
    expect(winter.every((r) => !r.ended && r.include)).toBe(true);
  });

  it('still includes fall classes on the last day of fall classes', () => {
    const last = toPreview(sample(), ctx({ today: '2026-12-09' }));
    expect(last.rows.filter((r) => r.group === 'fall').every((r) => r.include)).toBe(true);
  });
});

describe('buildings', () => {
  it('resolves codes and aliases in any case, and nothing else', () => {
    expect(resolveBuilding('bgsb', BUILDINGS)?.code).toBe('B&GS');
    expect(resolveBuilding('B&GS', BUILDINGS)?.code).toBe('B&GS');
    expect(resolveBuilding('nsc', BUILDINGS)?.code).toBe('NSC');
    expect(resolveBuilding('ZZZ', BUILDINGS)).toBeUndefined();
    expect(resolveBuilding('', BUILDINGS)).toBeUndefined();
  });

  it('flags a code that is not in the list, keeping what was printed', () => {
    const row = one({ building: 'XYZ', room: '12' });
    expect(row).toMatchObject({
      buildingCode: null,
      printedBuilding: 'XYZ',
      room: '12',
      flags: ['building_unknown'],
      include: true,
    });
    expect(canSave([row], 0)).toBe(false);
  });

  it('a picked building clears the building flag and nothing else', () => {
    const row = one({ building: null, room: null, session: null });
    expect(row.flags).toEqual(['building_missing', 'term_unknown']);
    const picked = withBuilding(row, 'NSC');
    expect(picked).toMatchObject({ buildingCode: 'NSC', flags: ['term_unknown'] });
  });

  it('a row with no building cannot become a request', () => {
    expect(() => toRequest(one({ building: null, room: null }))).toThrow();
  });
});

describe('terms', () => {
  it('a section in both grids runs from the fall start to the winter end', () => {
    expect(one({ session: 'both' })).toMatchObject({
      group: 'both',
      firstDate: '2026-09-09',
      lastDate: '2027-04-09',
      flags: [],
      include: true,
    });
  });

  it('a section in neither grid is flagged, left out, and given the default dates to show', () => {
    const row = one({ session: null }, { today: '2026-11-02' });
    expect(row).toMatchObject({
      group: 'unknown',
      flags: ['term_unknown'],
      include: false,
      firstDate: '2026-11-02',
      lastDate: '2026-12-09',
    });
  });

  it('a page with no academic year flags every row', () => {
    const p = toPreview({ academicYear: null, classes: [cls()], skipped: [] }, ctx());
    expect(p.rows[0]?.flags).toEqual(['term_unknown']);
    expect(p.terms).toEqual({ fall: null, winter: null });
  });

  it('a year the calendar does not have flags every row instead of using another year', () => {
    const row = one({}, {}, 2031);
    expect(row).toMatchObject({ group: 'unknown', flags: ['term_unknown'], include: false });
  });

  it('a calendar without a winter term flags winter and both, not fall', () => {
    const json = JSON.parse(
      readFileSync(
        new URL('../../../../data/campus/academic-calendar.json', import.meta.url),
        'utf8',
      ),
    ) as { academic_years: { terms: { kind: string }[] }[] };
    for (const y of json.academic_years) y.terms = y.terms.filter((x) => x.kind !== 'winter');
    const calendar = parseAcademicCalendar(json);
    expect(one({ session: 'fall' }, { calendar }).flags).toEqual([]);
    expect(one({ session: 'winter' }, { calendar }).flags).toEqual(['term_unknown']);
    expect(one({ session: 'both' }, { calendar }).flags).toEqual(['term_unknown']);
  });

  it('a term that has ended is shown but not included; the student may still include it', () => {
    const row = one({ session: 'fall' }, { today: '2027-01-05' });
    expect(row).toMatchObject({ ended: true, include: false });
    expect(setIncluded(row, true).include).toBe(true);
  });
});

describe('labels', () => {
  it('joins subject, number and component', () => {
    expect(classLabel(cls({ subject: 'NMM', number: '2270A', component: 'TUT' }))).toBe(
      'NMM 2270A TUT',
    );
  });

  it('never exceeds the 40 characters the server accepts', () => {
    const long = classLabel(
      cls({ subject: 'A'.repeat(30), number: '1234567890Z', component: 'LEC' }),
    );
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long).toBe(long.trim());
    expect(
      ScheduleItemInput.safeParse({ ...toRequest(withBuilding(one({}), 'NSC')), label: long })
        .success,
    ).toBe(true);
  });
});

describe('re-importing', () => {
  const first = toPreview(sample(), ctx());
  const filled = first.rows.map((r) => (r.buildingCode === null ? withBuilding(r, 'SEB') : r));
  const existing = filled.map((r, i) =>
    saved(r, `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`),
  );

  it('leaves out classes already saved, including labs whose building the student picked', () => {
    const again = toPreview(sample(), ctx({ existing }));
    expect(again.rows).toEqual([]);
    expect(again.alreadySaved).toBe(32);
  });

  it('keeps a class whose time changed since it was saved', () => {
    const moved = existing.map((e) =>
      e.label === 'ECE 2240A LEC' ? { ...e, start_secs: t(9, 30), end_secs: t(10, 30) } : e,
    );
    const again = toPreview(sample(), ctx({ existing: moved }));
    expect(again.rows.map((r) => r.label)).toEqual(['ECE 2240A LEC']);
    expect(again.alreadySaved).toBe(31);
  });

  it('keeps a class saved in another building, and one saved on other days', () => {
    const other = existing.map((e) =>
      e.label === 'ECE 2240A LEC'
        ? { ...e, building_code: 'NSC' }
        : e.label === 'ECE 2242B LEC'
          ? { ...e, weekdays: [3] }
          : e,
    );
    const again = toPreview(sample(), ctx({ existing: other }));
    expect(again.rows.map((r) => r.label).sort()).toEqual(['ECE 2240A LEC', 'ECE 2242B LEC']);
  });

  it('matches labels and codes in any case and days in any order', () => {
    const e = saved(withBuilding(one({ weekdays: [1, 3, 5] }), 'SEB'));
    const p = toPreview(
      { academicYear: 2026, classes: [cls({ weekdays: [1, 3, 5] })], skipped: [] },
      ctx({
        existing: [{ ...e, label: 'ece 2240a lec', building_code: 'seb', weekdays: [5, 1, 3] }],
      }),
    );
    expect(p.alreadySaved).toBe(1);
  });

  it('drops a class printed twice on the same page', () => {
    const p = toPreview({ academicYear: 2026, classes: [cls(), cls()], skipped: [] }, ctx());
    expect(p.rows).toHaveLength(1);
  });
});

describe('the item limit', () => {
  it('counts included rows against the classes already saved', () => {
    const rows = toPreview(sample(), ctx()).rows.map((r) =>
      r.buildingCode === null ? withBuilding(r, 'SEB') : r,
    );
    expect(saveBlockers(rows, MAX_SCHEDULE_ITEMS - 32)).toEqual({ needBuilding: 0, overLimit: 0 });
    expect(saveBlockers(rows, MAX_SCHEDULE_ITEMS - 31)).toEqual({ needBuilding: 0, overLimit: 1 });
    expect(canSave(rows, MAX_SCHEDULE_ITEMS - 31)).toBe(false);
    const fewer = rows.map((r, i) => (i === 0 ? setIncluded(r, false) : r));
    expect(canSave(fewer, MAX_SCHEDULE_ITEMS - 31)).toBe(true);
  });

  it('a row left out needs no building, and nothing included means nothing to save', () => {
    const row = one({ building: null, room: null });
    expect(saveBlockers([setIncluded(row, false)], 0)).toEqual({ needBuilding: 0, overLimit: 0 });
    expect(canSave([setIncluded(row, false)], 0)).toBe(false);
  });
});

describe('groupRows', () => {
  it('orders fall, winter, both, then unknown, and drops empty groups', () => {
    const rows = [
      one({ session: null }),
      one({ session: 'winter' }),
      one({ session: 'fall' }),
      one({ session: 'winter', weekdays: [2] }),
    ];
    expect(groupRows(rows).map((g) => [g.group, g.rows.length])).toEqual([
      ['fall', 1],
      ['winter', 2],
      ['unknown', 1],
    ]);
  });
});
