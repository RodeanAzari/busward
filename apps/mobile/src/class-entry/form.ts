import { ScheduleItem, ScheduleItemInput } from '@busward/shared';
import { buildings } from '../campus/buildings';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { formatClock, parseEndTime, parseStartTime } from './clock';
import { resolveBuilding } from '../timetable/to-items';
import { defaultDateRange, isIsoDate } from './dates';

// The manual class form (CLAUDE.md §6 item 2, §5.1 schedule item): what the student typed,
// checked with the server's own schedule item schema (packages/shared) so the app never accepts
// what the API would reject, then turned into the request body.

/** What the form holds: text as typed, except days. */
export type ClassFormValues = {
  readonly label: string;
  /** A building code, picked from data/campus/buildings.json (an older class may hold an alias). */
  readonly building: string;
  readonly room: string;
  /** ISO weekdays, 1 = Monday. */
  readonly weekdays: readonly number[];
  readonly start: string;
  readonly end: string;
  readonly firstDate: string;
  readonly lastDate: string;
};

export type FormField = keyof ClassFormValues;

export type FormErrorCode =
  | 'label_required'
  | 'label_too_long'
  | 'building_required'
  | 'building_invalid'
  | 'building_unknown'
  | 'room_too_long'
  | 'days_required'
  | 'time_required'
  | 'time_invalid'
  | 'end_not_after_start'
  | 'date_invalid'
  | 'last_before_first';

export type FormErrors = Partial<Record<FormField, FormErrorCode>>;

/** Fields the form does not show; editing a class keeps them as they were. */
export type HiddenFields = Pick<ScheduleItem, 'interval_weeks' | 'exdates' | 'kind'>;

const fields = ScheduleItem.shape;

/** Length limits, read from the server schema so the two cannot drift. */
export const limits = {
  label: fields.label.maxLength ?? 40,
  building: fields.building_code.maxLength ?? 8,
  room: fields.room.unwrap().unwrap().maxLength ?? 20,
} as const;

/** Building codes are stored upper case without spaces ("b&gs " → "B&GS"). */
export function normalizeBuildingCode(text: string): string {
  return text.replace(/\s+/g, '').toUpperCase();
}

export function emptyClassForm(today: string): ClassFormValues {
  return {
    label: '',
    building: '',
    room: '',
    weekdays: [],
    start: '',
    end: '',
    ...defaultDateRange(today),
  };
}

/** After "Save and add another": a blank class with the same dates. */
export function nextClassForm(previous: ClassFormValues): ClassFormValues {
  return { ...emptyClassForm(previous.firstDate), lastDate: previous.lastDate };
}

export function formFromItem(item: ScheduleItem): ClassFormValues {
  return {
    label: item.label,
    building: item.building_code,
    room: item.room ?? '',
    weekdays: item.weekdays,
    start: formatClock(item.start_secs),
    end: formatClock(item.end_secs),
    firstDate: item.first_date,
    lastDate: item.last_date,
  };
}

export function hiddenFieldsOf(item: ScheduleItem): HiddenFields {
  return { interval_weeks: item.interval_weeks, exdates: item.exdates, kind: item.kind };
}

/** Adds or removes a day; the result is sorted Monday first. */
export function toggleWeekday(days: readonly number[], day: number): number[] {
  const next = days.includes(day) ? days.filter((d) => d !== day) : [...days, day];
  return [...new Set(next)].sort((a, b) => a - b);
}

export type ValidationResult =
  | { readonly ok: true; readonly request: ScheduleItemInput }
  | { readonly ok: false; readonly errors: FormErrors };

export function validateClassForm(
  v: ClassFormValues,
  hidden: HiddenFields = { interval_weeks: 1, exdates: [], kind: 'class' },
): ValidationResult {
  const errors: FormErrors = {};

  const label = v.label.trim();
  if (label === '') errors.label = 'label_required';
  else if (!fields.label.safeParse(label).success) errors.label = 'label_too_long';

  const building = normalizeBuildingCode(v.building);
  if (building === '') errors.building = 'building_required';
  else if (!fields.building_code.safeParse(building).success) errors.building = 'building_invalid';
  // Only a building the app knows: the server finds the campus stops from the code, so an
  // unknown one would leave the class without a commute. The picker offers only known codes;
  // this catches an older class saved with a typed code.
  else if (resolveBuilding(building, buildings) === undefined) errors.building = 'building_unknown';

  const room = v.room.trim();
  if (room !== '' && !fields.room.safeParse(room).success) errors.room = 'room_too_long';

  const weekdays = [...new Set(v.weekdays)].sort((a, b) => a - b);
  if (weekdays.length === 0) errors.weekdays = 'days_required';

  const start = parseStartTime(v.start);
  if (!start.ok) errors.start = start.reason === 'empty' ? 'time_required' : 'time_invalid';
  const end = parseEndTime(v.end, start.ok ? start.secs : null);
  if (!end.ok) errors.end = end.reason === 'empty' ? 'time_required' : 'time_invalid';
  else if (start.ok && end.secs <= start.secs) errors.end = 'end_not_after_start';

  const firstDate = v.firstDate.trim();
  const lastDate = v.lastDate.trim();
  if (!isIsoDate(firstDate)) errors.firstDate = 'date_invalid';
  if (!isIsoDate(lastDate)) errors.lastDate = 'date_invalid';
  else if (isIsoDate(firstDate) && lastDate < firstDate) errors.lastDate = 'last_before_first';

  if (Object.keys(errors).length > 0 || !start.ok || !end.ok) return { ok: false, errors };

  const request: ScheduleItemInput = {
    label,
    building_code: building,
    room: room === '' ? null : room,
    weekdays,
    start_secs: start.secs,
    end_secs: end.secs,
    first_date: firstDate,
    last_date: lastDate,
    ...hidden,
  };
  // The server's schema is the last word; a field check above that let something through is a
  // bug here, so fail loudly instead of sending a request the API would reject.
  const parsed = ScheduleItemInput.safeParse(request);
  if (!parsed.success) {
    throw new Error(
      `Form check missed: ${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}`,
    );
  }
  return { ok: true, request };
}

/** The sentence shown under a field. */
export function errorMessage(code: FormErrorCode): string {
  const max =
    code === 'label_too_long'
      ? limits.label
      : code === 'room_too_long'
        ? limits.room
        : limits.building;
  return fill(strings.classEntry.errors[code], { max });
}

/**
 * What the building row says: "Pick a building" when empty, else the building's name with its
 * code, or the code as saved, marked as not in the list (never swapped for a near match).
 */
export function buildingRow(code: string): { title: string; detail?: string } {
  const s = strings.classEntry;
  if (code === '') return { title: s.buildingPick };
  const known = resolveBuilding(code, buildings);
  if (known === undefined) return { title: code, detail: s.buildingUnknown };
  return { title: known.name, detail: known.code };
}
