import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  parseDays,
  parseDraftMySchedule,
  parseLocation,
  parseTimeRange,
  type ImportedClass,
} from './draft-my-schedule';
import { decodeEntities, readTables } from './html-tables';

// Expected values are read off the real page (data/fixtures/timetables, a founder's own
// timetable saved from Draft My Schedule on 2026-12-03, name removed): its class list and its
// Fall and Winter grids.

const SAMPLE = readFileSync(
  new URL(
    '../../../../data/fixtures/timetables/draft-my-schedule-current-2026.htm',
    import.meta.url,
  ),
  'utf8',
);

const t = (h: number, m = 0) => h * 3600 + m * 60;

function parsed() {
  const r = parseDraftMySchedule(SAMPLE);
  if (!r.ok) throw new Error('sample did not parse');
  return r;
}

/** One class as "COURSE COMP SEC days start-end BUILDING-ROOM session", for compact checks. */
function line(c: ImportedClass): string {
  const hm = (s: number) =>
    `${String(Math.floor(s / 3600))}:${String((s % 3600) / 60).padStart(2, '0')}`;
  const where = c.building === null ? 'nowhere' : `${c.building}-${c.room ?? ''}`;
  return `${c.subject} ${c.number} ${c.component} ${c.section} ${c.weekdays.join('')} ${hm(c.startSecs)}-${hm(c.endSecs)} ${where} ${c.session ?? 'none'}`;
}

describe('parseDraftMySchedule on the real sample', () => {
  it('reads every in-person meeting with 24-hour times, place and session', () => {
    expect(parsed().classes.map(line)).toEqual([
      'COMPSCI 1027A LEC 001 1 15:30-17:30 WSC-55 fall',
      'COMPSCI 1027A LEC 001 3 15:30-16:30 WSC-55 fall',
      'COMPSCI 1027A LAB 005 5 9:30-10:30 MC-235 fall',
      'ECE 2205A LEC 001 4 13:30-14:30 SSC-2024 fall',
      'ECE 2205A LEC 001 4 18:30-20:30 SEB-2100 fall',
      'ECE 2205A TUT 003 3 9:30-11:30 HSB-236 fall',
      'ECE 2231B LEC 001 1 16:30-18:30 HSB-236 winter',
      'ECE 2231B LEC 001 5 13:30-14:30 SEB-2200 winter',
      'ECE 2231B TUT 002 3 12:30-14:30 WSC-55 winter',
      'ECE 2231B LAB 005 5 9:30-12:30 SEB-3107 winter',
      'ECE 2233B LEC 001 2 11:30-12:30 UCC-56 winter',
      'ECE 2233B LEC 001 3 14:30-15:30 HSB-236 winter',
      'ECE 2233B LEC 001 4 10:30-11:30 HSB-236 winter',
      'ECE 2233B TUT 002 2 9:30-10:30 TC-141 winter',
      'ECE 2233B LAB 004 1 9:30-12:30 SEB-3107 winter',
      'ECE 2236B LEC 001 1 14:30-16:30 BGSB-0165 winter',
      'ECE 2236B LEC 001 4 13:30-14:30 3M-3250 winter',
      'ECE 2236B TUT 002 1 12:30-13:30 3M-3250 winter',
      'ECE 2236B LAB 004 2 12:30-15:30 nowhere winter',
      'ECE 2240A LEC 001 4 8:30-9:30 SEB-1059 fall',
      'ECE 2240A TUT 002 2 9:30-10:30 BGSB-0165 fall',
      'ECE 2240A LAB 005 1 12:30-15:30 SEB-3107 fall',
      'ECE 2242B LEC 001 4 8:30-10:30 HSB-35 winter',
      'ECE 2242B LAB 004 2 15:30-18:30 SEB-3107 winter',
      'ECE 2277A LEC 002 3 13:30-15:30 WSC-55 fall',
      'ECE 2277A LEC 002 5 14:30-15:30 SEB-2200 fall',
      'ECE 2277A TUT 006 2 20:30-21:30 SEB-2200 fall',
      'ECE 2277A LAB 010 4 9:30-12:30 nowhere fall',
      'NMM 2270A LEC 001 135 8:30-9:30 NCB-101 fall',
      'NMM 2270A TUT 009 1 10:30-11:30 HSB-35 fall',
      'NMM 2276B LEC 001 135 8:30-9:30 NCB-101 winter',
      'NMM 2276B TUT 006 2 10:30-11:30 NCB-113 winter',
    ]);
  });

  it('keeps evening classes in the evening (the PDF prints them without pm)', () => {
    const tut = parsed().classes.find((c) => c.number === '2277A' && c.component === 'TUT');
    expect(tut).toMatchObject({ weekdays: [2], startSecs: t(20, 30), endSecs: t(21, 30) });
  });

  it('skips online sections with a reason instead of dropping them silently', () => {
    expect(parsed().skipped).toEqual([
      { subject: 'WRITING', number: '2130F', component: 'TUT', section: '005', reason: 'online' },
      { subject: 'WRITING', number: '2130F', component: 'LEC', section: '650', reason: 'online' },
    ]);
  });

  it('reads the status and the academic year, and never the student name', () => {
    const r = parsed();
    expect(new Set(r.classes.map((c) => c.status))).toEqual(new Set(['ENROLLED']));
    expect(r.academicYear).toBe(2026);
    expect(JSON.stringify(r)).not.toContain('Example');
  });
});

describe('parseDraftMySchedule on other input', () => {
  it('refuses a page with no class list', () => {
    expect(parseDraftMySchedule('<html><body><p>Sign in</p></body></html>')).toEqual({
      ok: false,
      reason: 'not_a_timetable',
    });
    expect(parseDraftMySchedule('')).toEqual({ ok: false, reason: 'not_a_timetable' });
  });

  const page = (meetings: string, delivery = 'In Person') => `
    <table><tr><th>Subject</th><th>Status</th><th>Course Number</th><th>Component</th>
      <th>Section</th><th>Days/Times/Location</th><th>Delivery Type</th></tr>
    <tr><td>ECE</td><td>ENROLLED</td><td>2240A</td><td>LAB</td><td>005</td>
      <td>${meetings}</td><td>${delivery}</td></tr></table>`;
  const meeting = (days: string, time: string, place: string) =>
    `<table><tr><td>${days}</td><td>${time}</td><td>${place}</td></tr></table>`;

  it('finds columns by header name, so a reordered table still reads', () => {
    const r = parseDraftMySchedule(page(meeting('Tu', '9:30 AM - 10:30 AM', 'TC-141')));
    expect(r.ok && r.classes.map((c) => [c.weekdays, c.startSecs, c.building, c.session])).toEqual([
      [[2], t(9, 30), 'TC', null],
    ]);
  });

  it('merges the same time and place on two lines into one class on both days', () => {
    const two = `<table>
      <tr><td>M</td><td>8:30 AM - 9:30 AM</td><td>NCB-101</td></tr>
      <tr><td>W</td><td>8:30 AM - 9:30 AM</td><td>NCB-101</td></tr>
      <tr><td>F</td><td>8:30 AM - 9:30 AM</td><td>NCB-113</td></tr></table>`;
    const r = parseDraftMySchedule(page(two));
    expect(r.ok && r.classes.map((c) => [c.weekdays, c.room])).toEqual([
      [[1, 3], '101'],
      [[5], '113'],
    ]);
  });

  it('reports a meeting it cannot read and keeps the readable ones', () => {
    const mixed = `<table>
      <tr><td>Tu</td><td>TBA</td><td>TC-141</td></tr>
      <tr><td>Th</td><td>1:30 PM - 2:30 PM</td><td>TC-141</td></tr></table>`;
    const r = parseDraftMySchedule(page(mixed));
    expect(r.ok && r.classes.map((c) => c.weekdays)).toEqual([[4]]);
    expect(r.ok && r.skipped.map((s) => s.reason)).toEqual(['unreadable']);
  });

  it('reports an in-person section with no meetings', () => {
    const r = parseDraftMySchedule(page(''));
    expect(r.ok && r.skipped.map((s) => s.reason)).toEqual(['no_meeting_time']);
    expect(r.ok && r.classes).toEqual([]);
  });

  it('ignores scripts and comments that look like tables', () => {
    const html = `<script>document.write('<table><tr><th>Subject</th></tr></table>')</script>
      <!-- <table><tr><td>x</td></tr></table> -->${page(meeting('F', '2:30 PM - 3:30 PM', 'SEB-2200'))}`;
    const r = parseDraftMySchedule(html);
    expect(r.ok && r.classes.map((c) => c.startSecs)).toEqual([t(14, 30)]);
  });
});

describe('parseTimeRange', () => {
  it('reads am and pm, including noon and midnight', () => {
    expect(parseTimeRange('8:30 AM - 9:30 AM')).toEqual([t(8, 30), t(9, 30)]);
    expect(parseTimeRange('11:30 AM - 12:30 PM')).toEqual([t(11, 30), t(12, 30)]);
    expect(parseTimeRange('12:30 PM -  1:30 PM')).toEqual([t(12, 30), t(13, 30)]);
    expect(parseTimeRange('6:30 PM - 8:30 PM')).toEqual([t(18, 30), t(20, 30)]);
    expect(parseTimeRange('11:00 PM - 12:00 AM')).toEqual([t(23), t(24)]);
    expect(parseTimeRange('12:00 AM - 1:00 AM')).toEqual([0, t(1)]);
    expect(parseTimeRange('9:30 a.m. - 10:30 p.m.')).toEqual([t(9, 30), t(22, 30)]);
  });

  it('refuses anything else, never guessing am or pm', () => {
    for (const bad of [
      '08:30 - 09:30',
      'TBA',
      '-',
      '',
      '13:30 PM - 2:30 PM',
      '9:60 AM - 10:00 AM',
      '2:30 PM - 1:30 PM',
      '9:30 AM - 9:30 AM',
      '0:30 AM - 1:00 AM',
    ])
      expect(parseTimeRange(bad), bad).toBeNull();
  });
});

describe('parseDays', () => {
  it('reads Western day letters in any case', () => {
    expect(parseDays('M W F')).toEqual([1, 3, 5]);
    expect(parseDays(' Tu  Th ')).toEqual([2, 4]);
    expect(parseDays('sa su')).toEqual([6, 7]);
    expect(parseDays('F M')).toEqual([1, 5]);
  });

  it('refuses an empty cell or an unknown token', () => {
    expect(parseDays('')).toBeNull();
    expect(parseDays('M T')).toBeNull();
    expect(parseDays('Mon')).toBeNull();
  });
});

describe('parseLocation', () => {
  it('splits CODE-ROOM at the first hyphen', () => {
    expect(parseLocation('WSC-55')).toEqual({ building: 'WSC', room: '55' });
    expect(parseLocation('3M-3250')).toEqual({ building: '3M', room: '3250' });
    expect(parseLocation('BGSB-0165')).toEqual({ building: 'BGSB', room: '0165' });
    expect(parseLocation('SEB-2100A')).toEqual({ building: 'SEB', room: '2100A' });
  });

  it('gives nulls for no location or one it does not understand', () => {
    expect(parseLocation('')).toEqual({ building: null, room: null });
    expect(parseLocation('TBA')).toEqual({ building: null, room: null });
    expect(parseLocation('ONLINE CLASS')).toEqual({ building: null, room: null });
  });
});

describe('html-tables', () => {
  it('decodes entities and leaves unknown ones', () => {
    expect(decodeEntities('A&nbsp;&amp;&#66;&#x43;&bogus;')).toBe('A &BC&bogus;');
  });

  it('keeps nested tables inside their cell and out of its text', () => {
    const [outer] = readTables(
      '<table><tr><td>a<table><tr><td>b</td></tr></table>c</td></tr></table>',
    );
    const cell = outer?.rows[0]?.[0];
    expect(cell?.text).toBe('a c');
    expect(cell?.tables[0]?.rows[0]?.[0]?.text).toBe('b');
  });

  it('survives unclosed cells, rows and tables', () => {
    const [outer] = readTables('<table><tr><td>a<td>b<tr><td>c');
    expect(outer?.rows.map((r) => r.map((c) => c.text))).toEqual([['a', 'b'], ['c']]);
  });
});
