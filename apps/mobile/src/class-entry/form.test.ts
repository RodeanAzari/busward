import { describe, expect, it } from 'vitest';
import { ScheduleItem, ScheduleItemInput } from '../../../../packages/shared/src/api';
import { buildings } from '../campus/buildings';
import {
  buildingRow,
  emptyClassForm,
  errorMessage,
  formFromItem,
  hiddenFieldsOf,
  limits,
  nextClassForm,
  normalizeBuildingCode,
  toggleWeekday,
  validateClassForm,
  type ClassFormValues,
  type FormErrors,
} from './form';

const good: ClassFormValues = {
  label: 'MATH 1600',
  building: 'mc',
  room: '110',
  weekdays: [3, 1, 5],
  start: '930',
  end: '1020',
  firstDate: '2026-11-25',
  lastDate: '2027-03-16',
};

function errorsOf(v: Partial<ClassFormValues>): FormErrors {
  const r = validateClassForm({ ...good, ...v });
  return r.ok ? {} : r.errors;
}

describe('validateClassForm: a good form becomes the server request', () => {
  it('maps every field and applies the server defaults for hidden fields', () => {
    const r = validateClassForm(good);
    expect(r).toEqual({
      ok: true,
      request: {
        label: 'MATH 1600',
        building_code: 'MC',
        room: '110',
        weekdays: [1, 3, 5],
        start_secs: 9.5 * 3600,
        end_secs: 10 * 3600 + 20 * 60,
        first_date: '2026-11-25',
        last_date: '2027-03-16',
        interval_weeks: 1,
        exdates: [],
        kind: 'class',
      },
    });
    if (r.ok) expect(ScheduleItemInput.safeParse(r.request).success).toBe(true);
  });

  it('trims text, and an empty room is null (room is optional)', () => {
    const r = validateClassForm({
      ...good,
      label: '  MATH 1600 ',
      room: '   ',
      building: ' b&gs ',
    });
    expect(r.ok && r.request.label).toBe('MATH 1600');
    expect(r.ok && r.request.room).toBeNull();
    expect(r.ok && r.request.building_code).toBe('B&GS');
  });

  it('editing keeps the fields the form does not show (week interval, exception dates, kind)', () => {
    const hidden = { interval_weeks: 2, exdates: ['2026-12-02'], kind: 'exam' as const };
    const r = validateClassForm(good, hidden);
    expect(r.ok && r.request).toMatchObject(hidden);
  });
});

describe('validateClassForm: field rules match the server schema', () => {
  it('label: required, at most 40 characters after trimming', () => {
    expect(errorsOf({ label: '' }).label).toBe('label_required');
    expect(errorsOf({ label: '   ' }).label).toBe('label_required');
    expect(errorsOf({ label: 'x'.repeat(40) }).label).toBeUndefined();
    expect(errorsOf({ label: ` ${'x'.repeat(40)} ` }).label).toBeUndefined();
    expect(errorsOf({ label: 'x'.repeat(41) }).label).toBe('label_too_long');
    expect(limits.label).toBe(40);
  });

  it('building: required, letters, digits and & only, at most 8', () => {
    expect(errorsOf({ building: '' }).building).toBe('building_required');
    expect(errorsOf({ building: 'ACEB' }).building).toBeUndefined();
    expect(errorsOf({ building: 'A1B2C3D4E' }).building).toBe('building_invalid');
    expect(errorsOf({ building: 'N-S' }).building).toBe('building_invalid');
    expect(errorsOf({ building: 'É' }).building).toBe('building_invalid');
  });

  // The server finds a class's campus stops from its building code, so a code the app does not
  // know would leave the class without a commute. It is flagged, never sent or guessed.
  it('building: a well-formed code that is not in the building list is refused', () => {
    expect(errorsOf({ building: 'a1b2c3d4' }).building).toBe('building_unknown');
    expect(errorsOf({ building: 'ZZZ' }).building).toBe('building_unknown');
    // Close to a real code (MC, SEB) is still not that code.
    expect(errorsOf({ building: 'MCC' }).building).toBe('building_unknown');
    expect(errorsOf({ building: 'SE' }).building).toBe('building_unknown');
  });

  it('every bundled building code is accepted, and saved as that code', () => {
    for (const b of buildings) {
      const r = validateClassForm({ ...good, building: b.code });
      expect(r.ok && r.request.building_code, b.code).toBe(b.code);
    }
  });

  it('an alias the server also knows is accepted as stored (an older class)', () => {
    // BGSB is an alias of B&GS in data/campus/buildings.json; the server maps it the same way.
    expect(buildings.find((b) => b.code === 'B&GS')?.aliases).toContain('BGSB');
    const r = validateClassForm({ ...good, building: 'bgsb' });
    expect(r.ok && r.request.building_code).toBe('BGSB');
  });

  it('every building code the form accepts, the server accepts', () => {
    for (const code of ['A', 'B&GS', 'x9', 'ABCDEFGH', 'ABCDEFGHI', 'a b', 'N.S', '&', 'mc']) {
      const formOk = errorsOf({ building: code }).building === undefined;
      const serverOk = ScheduleItem.shape.building_code.safeParse(
        normalizeBuildingCode(code),
      ).success;
      if (formOk) expect(serverOk, code).toBe(true);
    }
  });

  it('room: at most 20 characters', () => {
    expect(errorsOf({ room: 'r'.repeat(20) }).room).toBeUndefined();
    expect(errorsOf({ room: 'r'.repeat(21) }).room).toBe('room_too_long');
  });

  it('days: at least one', () => {
    expect(errorsOf({ weekdays: [] }).weekdays).toBe('days_required');
    expect(errorsOf({ weekdays: [7] }).weekdays).toBeUndefined();
  });

  it('repeated days are sent once (the server rejects repeats)', () => {
    const r = validateClassForm({ ...good, weekdays: [2, 2, 4] });
    expect(r.ok && r.request.weekdays).toEqual([2, 4]);
  });

  it('times: required and readable', () => {
    expect(errorsOf({ start: '' }).start).toBe('time_required');
    expect(errorsOf({ start: '9:75' }).start).toBe('time_invalid');
    expect(errorsOf({ end: '' }).end).toBe('time_required');
    expect(errorsOf({ end: 'soon' }).end).toBe('time_invalid');
  });

  it('end must be after start', () => {
    expect(errorsOf({ start: '10am', end: '9am' }).end).toBe('end_not_after_start');
    expect(errorsOf({ start: '10am', end: '10am' }).end).toBe('end_not_after_start');
    expect(errorsOf({ start: '10am', end: '10:05am' }).end).toBeUndefined();
    expect(errorsOf({ start: '23:00', end: '10' }).end).toBe('end_not_after_start');
  });

  it('a class running to midnight ends at 86 400', () => {
    const r = validateClassForm({ ...good, start: '22:00', end: '12am' });
    expect(r.ok && r.request.end_secs).toBe(86_400);
  });

  it('a class starting at midnight starts at 0', () => {
    const r = validateClassForm({ ...good, start: '12:00 am', end: '1am' });
    expect(r.ok && r.request.start_secs).toBe(0);
  });

  it('dates: real dates, last not before first; one day is fine', () => {
    expect(errorsOf({ firstDate: '2026-02-30' }).firstDate).toBe('date_invalid');
    expect(errorsOf({ lastDate: 'soon' }).lastDate).toBe('date_invalid');
    expect(errorsOf({ lastDate: '2026-11-24' }).lastDate).toBe('last_before_first');
    expect(errorsOf({ lastDate: '2026-11-25' }).lastDate).toBeUndefined();
  });

  it('reports every problem at once, not only the first', () => {
    const errors = errorsOf({ label: '', building: '', weekdays: [], start: '', end: '' });
    expect(Object.keys(errors).sort()).toEqual(['building', 'end', 'label', 'start', 'weekdays']);
  });
});

describe('form setup', () => {
  it('a new form is blank and runs over the default date range', () => {
    const f = emptyClassForm('2026-11-25');
    expect(f).toMatchObject({
      label: '',
      building: '',
      room: '',
      weekdays: [],
      start: '',
      end: '',
    });
    expect(f.firstDate).toBe('2026-11-25');
    expect(f.lastDate).toBe('2026-12-09'); // end of Fall classes (Q28)
  });

  it('"add another" clears the class but keeps the dates the student set', () => {
    const next = nextClassForm({ ...good, firstDate: '2027-01-05', lastDate: '2027-04-07' });
    expect(next).toEqual({
      label: '',
      building: '',
      room: '',
      weekdays: [],
      start: '',
      end: '',
      firstDate: '2027-01-05',
      lastDate: '2027-04-07',
    });
  });

  it('an existing class opens in the form and saves back unchanged', () => {
    const item = ScheduleItem.parse({
      id: '0b8f0a52-6f0e-4a51-9c39-0a0c1f3e2b11',
      label: 'MATH 1600',
      building_code: 'MC',
      room: null,
      weekdays: [2, 4],
      start_secs: 13 * 3600 + 30 * 60,
      end_secs: 14 * 3600 + 50 * 60,
      first_date: '2026-09-08',
      last_date: '2026-12-08',
      interval_weeks: 2,
      exdates: ['2026-10-13'],
      kind: 'class',
    });
    const form = formFromItem(item);
    expect(form.start).toBe('1:30 pm');
    expect(form.room).toBe('');
    const r = validateClassForm(form, hiddenFieldsOf(item));
    expect(r).toEqual({ ok: true, request: { ...item, id: undefined } });
  });

  it('toggleWeekday adds, removes and keeps Monday first', () => {
    expect(toggleWeekday([], 3)).toEqual([3]);
    expect(toggleWeekday([5, 1], 3)).toEqual([1, 3, 5]);
    expect(toggleWeekday([1, 3, 5], 3)).toEqual([1, 5]);
  });

  it('normalizeBuildingCode upper-cases and drops spaces', () => {
    expect(normalizeBuildingCode(' b & gs ')).toBe('B&GS');
  });

  it('the building row: a prompt when empty, the name and code when known', () => {
    expect(buildingRow('')).toEqual({ title: 'Pick a building' });
    const mc = buildings.find((b) => b.code === 'MC');
    expect(buildingRow('MC')).toEqual({ title: mc?.name, detail: 'MC' });
    // An older class saved with an alias shows the building it names, with its real code.
    expect(buildingRow('BGSB')).toEqual({
      title: buildings.find((b) => b.code === 'B&GS')?.name,
      detail: 'B&GS',
    });
  });

  it('editing a class with an unknown code shows that code, marked, not a near match', () => {
    expect(buildingRow('MCC')).toEqual({ title: 'MCC', detail: 'Not in our building list' });
    const form = formFromItem(
      ScheduleItem.parse({
        id: '0b8f0a52-6f0e-4a51-9c39-0a0c1f3e2b11',
        label: 'MATH 1600',
        building_code: 'MCC',
        room: null,
        weekdays: [2],
        start_secs: 9 * 3600,
        end_secs: 10 * 3600,
        first_date: '2026-09-08',
        last_date: '2026-12-08',
        interval_weeks: 1,
        exdates: [],
        kind: 'class',
      }),
    );
    expect(form.building).toBe('MCC');
    const r = validateClassForm(form);
    expect(r.ok ? undefined : r.errors.building).toBe('building_unknown');
  });

  it('error messages fill in the limits', () => {
    expect(errorMessage('label_too_long')).toContain('40');
    expect(errorMessage('room_too_long')).toContain('20');
    expect(errorMessage('building_invalid')).toContain('8');
    expect(errorMessage('building_unknown')).not.toContain('{');
    expect(errorMessage('days_required')).not.toContain('{');
  });
});
