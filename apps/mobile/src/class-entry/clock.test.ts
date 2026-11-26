import { describe, expect, it } from 'vitest';
import { formatClock, meridiemOf, parseEndTime, parseStartTime, withMeridiem } from './clock';

const t = (h: number, m = 0) => h * 3600 + m * 60;
const start = (text: string) => parseStartTime(text);
const startSecs = (text: string) => {
  const r = parseStartTime(text);
  if (!r.ok) throw new Error(`no parse: ${text}`);
  return r.secs;
};
const endSecs = (text: string, from: number | null) => {
  const r = parseEndTime(text, from);
  if (!r.ok) throw new Error(`no parse: ${text}`);
  return r.secs;
};

describe('parseStartTime: the forms a student types', () => {
  it.each([
    ['9:30', t(9, 30)],
    ['930', t(9, 30)],
    ['9.30', t(9, 30)],
    ['9', t(9)],
    ['1130', t(11, 30)],
    ['11:30 am', t(11, 30)],
    ['9:30pm', t(21, 30)],
    ['9:30 P.M.', t(21, 30)],
    ['9:30 a.m.', t(9, 30)],
    ['7p', t(19)],
    [' 10 : 30 ', t(10, 30)],
  ])('%s', (text, secs) => {
    expect(startSecs(text)).toBe(secs);
  });

  it('reads 24-hour times without asking about am or pm', () => {
    expect(start('14:30')).toEqual({ ok: true, secs: t(14, 30), guessed: false });
    expect(start('1430')).toEqual({ ok: true, secs: t(14, 30), guessed: false });
    expect(start('08:00')).toEqual({ ok: true, secs: t(8), guessed: false });
    expect(start('23:59')).toEqual({ ok: true, secs: t(23, 59), guessed: false });
    expect(start('0:30')).toEqual({ ok: true, secs: t(0, 30), guessed: false });
  });

  it('12 am is midnight (0) and 12 pm is noon', () => {
    expect(startSecs('12:00 am')).toBe(0);
    expect(startSecs('12am')).toBe(0);
    expect(startSecs('12:00 pm')).toBe(t(12));
    expect(startSecs('12:15pm')).toBe(t(12, 15));
  });

  it('guesses morning for 8–11 and afternoon for 12–7, and says it guessed', () => {
    expect(start('8')).toEqual({ ok: true, secs: t(8), guessed: true });
    expect(start('11:30')).toEqual({ ok: true, secs: t(11, 30), guessed: true });
    expect(start('12')).toEqual({ ok: true, secs: t(12), guessed: true });
    expect(start('1')).toEqual({ ok: true, secs: t(13), guessed: true });
    expect(start('7:00')).toEqual({ ok: true, secs: t(19), guessed: true });
  });

  it('a typed am or pm is never overridden by the guess', () => {
    expect(start('7am')).toEqual({ ok: true, secs: t(7), guessed: false });
    expect(start('9pm')).toEqual({ ok: true, secs: t(21), guessed: false });
    expect(startSecs('08pm')).toBe(t(20));
  });

  it('empty text is "required", not "invalid"', () => {
    expect(start('')).toEqual({ ok: false, reason: 'empty' });
    expect(start('   ')).toEqual({ ok: false, reason: 'empty' });
  });

  it.each([
    '9:60',
    '25:00',
    '24:00',
    '14pm',
    '0am',
    '9:3',
    'nine',
    '9:30x',
    '12345',
    '-9',
    '9::30',
  ])('rejects %s', (text) => {
    expect(start(text)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('every accepted start fits the server range 0–86 399', () => {
    for (const text of ['0:00', '23:59', '12am', '11:59pm']) {
      const s = startSecs(text);
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThanOrEqual(86_399);
    }
  });
});

describe('parseEndTime', () => {
  it('picks the first matching time after the start when am/pm is left out', () => {
    expect(endSecs('1020', t(9, 30))).toBe(t(10, 20));
    expect(endSecs('1220', t(11, 30))).toBe(t(12, 20));
    expect(endSecs('120', t(11, 30))).toBe(t(13, 20));
    expect(endSecs('9', t(18))).toBe(t(21));
    expect(endSecs('11:20', t(8, 30))).toBe(t(11, 20));
    // Strictly after: the same clock time as the start means twelve hours later.
    expect(endSecs('9', t(9))).toBe(t(21));
  });

  it('midnight as an end is 86 400, the end of the day', () => {
    expect(endSecs('12am', t(22))).toBe(86_400);
    expect(endSecs('24:00', t(22))).toBe(86_400);
    expect(endSecs('0:00', t(22))).toBe(86_400);
    expect(endSecs('12', t(23))).toBe(86_400);
  });

  it('an explicit am/pm or 24-hour end is kept even if it is before the start', () => {
    expect(parseEndTime('9am', t(10))).toEqual({ ok: true, secs: t(9), guessed: false });
    expect(parseEndTime('09:00', t(10))).toEqual({ ok: true, secs: t(9), guessed: false });
  });

  it('with no later match it gives the pm time, which the form reports as before the start', () => {
    expect(endSecs('10', t(23))).toBe(t(22));
  });

  it('without a valid start it guesses like a start time', () => {
    expect(parseEndTime('1020', null)).toEqual({ ok: true, secs: t(10, 20), guessed: true });
    expect(parseEndTime('3', null)).toEqual({ ok: true, secs: t(15), guessed: true });
  });

  it('empty and invalid', () => {
    expect(parseEndTime('', t(9))).toEqual({ ok: false, reason: 'empty' });
    expect(parseEndTime('24:01', t(9))).toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('formatClock and withMeridiem', () => {
  it('formats 12-hour times', () => {
    expect(formatClock(0)).toBe('12:00 am');
    expect(formatClock(t(9, 5))).toBe('9:05 am');
    expect(formatClock(t(12))).toBe('12:00 pm');
    expect(formatClock(t(23, 59))).toBe('11:59 pm');
    expect(formatClock(86_400)).toBe('12:00 am');
  });

  it('what is formatted parses back to the same time (edit screen round trip)', () => {
    for (let secs = 0; secs < 86_400; secs += 300) {
      expect(startSecs(formatClock(secs))).toBe(secs);
      expect(endSecs(formatClock(secs + 300), secs)).toBe(secs + 300);
    }
  });

  it('tapping am or pm keeps the clock time and switches the half of the day', () => {
    expect(withMeridiem(t(9, 30), 'pm')).toBe('9:30 pm');
    expect(withMeridiem(t(21, 30), 'am')).toBe('9:30 am');
    expect(withMeridiem(t(12, 15), 'am')).toBe('12:15 am');
    expect(withMeridiem(t(0, 15), 'pm')).toBe('12:15 pm');
    expect(withMeridiem(t(9), 'am')).toBe('9:00 am');
    expect(withMeridiem(86_400, 'pm')).toBe('12:00 pm');
  });

  it('meridiemOf', () => {
    expect(meridiemOf(0)).toBe('am');
    expect(meridiemOf(t(11, 59))).toBe('am');
    expect(meridiemOf(t(12))).toBe('pm');
    expect(meridiemOf(86_400)).toBe('am');
  });
});
