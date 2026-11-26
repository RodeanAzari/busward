import { strings } from '../strings';

// Typed class times (CLAUDE.md §6: five classes in under two minutes, so no picker wheels).
// The student types "930", "9:30", "9.30pm" or "14:30"; am or pm is guessed when left out and
// shown so it can be flipped with one tap. Times are local seconds-of-day (§8 Time), as the
// server's schedule item expects: start 0–86 399, end 1–86 400 (86 400 = midnight at the end).

const HALF_DAY = 12 * 3600;
const DAY = 24 * 3600;

type Meridiem = 'am' | 'pm';

/** What was typed, before deciding am or pm. */
type ParsedClock =
  | { readonly kind: 'h24'; readonly secs: number } // 13:05, 08:00, 0:30, 24:00
  | {
      readonly kind: 'h12';
      readonly hour: number;
      readonly minute: number;
      readonly meridiem: Meridiem | null;
    };

export type ClockResult =
  | {
      readonly ok: true;
      readonly secs: number;
      /** am/pm was guessed, not typed. */ readonly guessed: boolean;
    }
  | { readonly ok: false; readonly reason: 'empty' | 'invalid' };

/** Parse typed text. Spaces, dots ("p.m.") and case are ignored. */
function parseClock(text: string): ParsedClock | 'empty' | 'invalid' {
  const s = text
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/([ap])\.?(m\.?)?$/, '$1');
  if (s === '') return 'empty';
  const m = /^(\d{1,2})(?:[:.h]?(\d{2}))?([ap])?$/.exec(s);
  if (m === null) return 'invalid';
  const [, hourText = '', minuteText, suffix] = m;
  const hour = Number(hourText);
  const minute = minuteText === undefined ? 0 : Number(minuteText);
  if (minute > 59) return 'invalid';
  const meridiem: Meridiem | null = suffix === 'a' ? 'am' : suffix === 'p' ? 'pm' : null;

  // A leading zero ("08:00"), hour 0 or an hour past 12 reads as a 24-hour time.
  const is24h = hour === 0 || hour > 12 || (hourText.length === 2 && hourText.startsWith('0'));
  if (is24h) {
    if (meridiem !== null && hour !== 0 && hour <= 12) {
      // "08pm": treat as 12-hour with the suffix the student typed.
      return { kind: 'h12', hour, minute, meridiem };
    }
    if (meridiem !== null) return 'invalid'; // "14pm", "0am"
    if (hour === 24 && minute === 0) return { kind: 'h24', secs: DAY };
    if (hour > 23) return 'invalid';
    return { kind: 'h24', secs: hour * 3600 + minute * 60 };
  }
  return { kind: 'h12', hour, minute, meridiem };
}

/** 12-hour clock to seconds: 12 am is 0, 12 pm is noon. */
function h12ToSecs(hour: number, minute: number, meridiem: Meridiem): number {
  return (hour % 12) * 3600 + minute * 60 + (meridiem === 'pm' ? HALF_DAY : 0);
}

/**
 * Guess for a start time with no am/pm: 8–11 are morning, 12 is noon and 1–7 are afternoon or
 * evening (classes do not start between 1 and 7 am).
 */
function guessStart(hour: number): Meridiem {
  return hour >= 8 && hour <= 11 ? 'am' : 'pm';
}

/** A class start time. Midnight is 0; "24:00" is not a start. */
export function parseStartTime(text: string): ClockResult {
  const p = parseClock(text);
  if (p === 'empty' || p === 'invalid') return { ok: false, reason: p };
  if (p.kind === 'h24') {
    return p.secs >= DAY
      ? { ok: false, reason: 'invalid' }
      : { ok: true, secs: p.secs, guessed: false };
  }
  const meridiem = p.meridiem ?? guessStart(p.hour);
  return { ok: true, secs: h12ToSecs(p.hour, p.minute, meridiem), guessed: p.meridiem === null };
}

/**
 * A class end time. Midnight as an end ("12 am", "0:00", "24:00") is 86 400, the end of the
 * day. With no am/pm, the end is the first matching time after `startSecs` ("1020" after 9:30
 * am is 10:20 am; "120" after 11:30 am is 1:20 pm). With no valid start, it is guessed as a
 * start would be. A result not after the start is returned as is: the form reports it.
 */
export function parseEndTime(text: string, startSecs: number | null): ClockResult {
  const p = parseClock(text);
  if (p === 'empty' || p === 'invalid') return { ok: false, reason: p };
  const asEnd = (secs: number) => (secs === 0 ? DAY : secs);
  if (p.kind === 'h24') return { ok: true, secs: asEnd(p.secs), guessed: false };
  if (p.meridiem !== null) {
    return { ok: true, secs: asEnd(h12ToSecs(p.hour, p.minute, p.meridiem)), guessed: false };
  }
  if (startSecs === null) {
    return {
      ok: true,
      secs: asEnd(h12ToSecs(p.hour, p.minute, guessStart(p.hour))),
      guessed: true,
    };
  }
  const candidates = [h12ToSecs(p.hour, p.minute, 'am'), h12ToSecs(p.hour, p.minute, 'pm')].map(
    asEnd,
  );
  const after = candidates.filter((c) => c > startSecs).sort((a, b) => a - b)[0];
  return { ok: true, secs: after ?? h12ToSecs(p.hour, p.minute, 'pm'), guessed: true };
}

/** am or pm of a seconds-of-day value; 86 400 (midnight at the end) is am. */
export function meridiemOf(secs: number): Meridiem {
  return secs % DAY < HALF_DAY ? 'am' : 'pm';
}

/** "9:30 am", "12:00 pm"; 0 and 86 400 are both "12:00 am". */
export function formatClock(secs: number): string {
  const s = strings.classEntry;
  const inDay = secs % DAY;
  const hour = Math.floor(inDay / 3600);
  const minute = Math.floor((inDay % 3600) / 60);
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${String(h12)}:${String(minute).padStart(2, '0')} ${hour < 12 ? s.am : s.pm}`;
}

/**
 * The text to put in a time field when am or pm is tapped: the same clock time with the chosen
 * half of the day, written out so it is no longer guessed.
 */
export function withMeridiem(secs: number, meridiem: Meridiem): string {
  const base = secs % HALF_DAY;
  return formatClock(meridiem === 'pm' ? base + HALF_DAY : base);
}
