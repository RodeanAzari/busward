import { readFileSync } from 'node:fs';
import { parseAcademicCalendar } from '@busward/campus/calendar';
import { ScheduleItem } from '@busward/shared';
import { describe, expect, it } from 'vitest';
import {
  at,
  backup,
  item,
  lastBus,
  outbound,
  PLAN_ID,
  primary,
  RETURN_ID,
  returnNext,
  returnTrip,
  todayResponse,
} from './fixtures';
import { scheduledBus } from './live';
import {
  backupText,
  calendarReason,
  classStartAt,
  classTimingText,
  leaveCountdown,
  minutesVsClass,
  routeName,
  splitToday,
  viewCommute,
} from './view-model';

const items = [item];

describe('viewCommute: outbound', () => {
  it('a planned commute is upcoming, with its primary and backup', () => {
    const v = viewCommute(outbound(), items, at('13:00'));
    expect(v.status).toBe('upcoming');
    expect(v.bus?.option).toBe(primary);
    expect(v.backup?.bus.option).toBe(backup);
    expect(v.backup?.minutesLate).toBe(0);
    expect(v.item?.label).toBe('CALC 1000');
    expect(v.canSkip).toBe(true);
    expect(v.canReportMissed).toBe(true);
  });

  it('keeps the server’s minutes late for the backup before the monitor starts', () => {
    const v = viewCommute(
      outbound({ backup: { option: backup, minutes_late: 6 } }),
      items,
      at('13:00'),
    );
    expect(v.backup?.minutesLate).toBe(6);
  });

  it('stays up after the bus has left, so "I missed it" still works, until arrival time', () => {
    const v = viewCommute(outbound({ state: 'DONE' }), items, at('13:45'));
    expect(v.status).toBe('upcoming');
    expect(v.canReportMissed).toBe(true);
    // DONE is past "leave now": the server refuses a skip, so it is not offered.
    expect(v.canSkip).toBe(false);
    expect(viewCommute(outbound(), items, at('14:05')).status).toBe('finished');
  });

  it('NO_ROUTE is shown in the app (never by push) until the target time', () => {
    const c = outbound({ state: 'NO_ROUTE', primary: null, backup: null, leave_at: null });
    const v = viewCommute(c, items, at('13:00'));
    expect(v.status).toBe('no_route');
    expect(v.bus).toBeNull();
    expect(v.canSkip).toBe(true);
    expect(v.canReportMissed).toBe(false);
    expect(viewCommute(c, items, at('14:20')).status).toBe('finished');
  });

  it('a commute with no primary is no_route whatever its state says', () => {
    expect(viewCommute(outbound({ primary: null }), items, at('13:00')).status).toBe('no_route');
  });

  it('EXPIRED (no bus gets there any more) shows no bus and no "I missed it"', () => {
    const v = viewCommute(outbound({ state: 'EXPIRED' }), items, at('13:50'));
    expect(v.status).toBe('expired');
    expect(v.bus).toBeNull();
    expect(v.canReportMissed).toBe(false);
  });

  it('SKIPPED is skipped and cannot be skipped again', () => {
    const v = viewCommute(outbound({ state: 'SKIPPED' }), items, at('13:00'));
    expect(v.status).toBe('skipped');
    expect(v.canSkip).toBe(false);
  });

  it('a class no longer in the schedule leaves item null', () => {
    expect(viewCommute(outbound(), [], at('13:00')).item).toBeNull();
    expect(viewCommute(outbound(), undefined, at('13:00')).item).toBeNull();
  });
});

describe('viewCommute: return trip', () => {
  it('shows the next bus home not yet gone, then the later ones, and the last bus', () => {
    const v = viewCommute(returnTrip(), items, at('15:40'));
    expect(v.status).toBe('upcoming');
    expect(v.bus?.option).toBe(returnNext[1]);
    expect(v.laterBuses).toEqual([]);
    expect(v.lastBus).toBe(lastBus);
    expect(v.canReportMissed).toBe(false);
  });

  it('before the first leaves, the second is a later bus', () => {
    const v = viewCommute(returnTrip(), items, at('15:00'));
    expect(v.bus?.option).toBe(returnNext[0]);
    expect(v.laterBuses).toEqual([returnNext[1]]);
  });

  it('falls back to the last bus, and is finished once it has gone', () => {
    expect(viewCommute(returnTrip(), items, at('16:00')).bus?.option).toBe(lastBus);
    expect(viewCommute(returnTrip(), items, Date.parse('2026-11-27T04:46:00Z')).status).toBe(
      'finished',
    );
  });

  it('with no bus home at all it is no_route', () => {
    const c = returnTrip({ next: [], last_bus: null });
    expect(viewCommute(c, items, at('15:00')).status).toBe('no_route');
  });
});

describe('splitToday', () => {
  it('the first commute still to do comes first; finished ones are dropped', () => {
    const today = todayResponse([outbound(), returnTrip()]);
    const early = splitToday(today, items, at('13:00'));
    expect(early.next?.id).toBe(PLAN_ID);
    expect(early.later.map((v) => v.id)).toEqual([RETURN_ID]);

    const afterClass = splitToday(today, items, at('15:00'));
    expect(afterClass.next?.id).toBe(RETURN_ID);
    expect(afterClass.later).toEqual([]);
  });

  it('a skipped commute is never the next one but stays in the list', () => {
    const today = todayResponse([outbound({ state: 'SKIPPED' }), returnTrip()]);
    const split = splitToday(today, items, at('13:00'));
    expect(split.next?.id).toBe(RETURN_ID);
    expect(split.later.map((v) => v.status)).toEqual(['skipped']);
  });

  it('nothing today', () => {
    expect(splitToday(todayResponse([]), items, at('13:00'))).toEqual({ next: null, later: [] });
  });
});

describe('class timing', () => {
  it('finds the class start from the target time and the schedule', () => {
    // target 9:20 Toronto, class 9:30: the buffer is 10 min.
    expect(classStartAt('2026-11-26T14:20:00Z', 9.5 * 3600)).toBe('2026-11-26T14:30:00.000Z');
  });

  it('works on a DST change day', () => {
    // 2026-03-08 is EDT (UTC−4) by 9:20: 13:20Z.
    expect(classStartAt('2026-03-08T13:20:00Z', 9.5 * 3600)).toBe('2026-03-08T13:30:00.000Z');
  });

  it('is null when the schedule no longer fits the plan', () => {
    expect(classStartAt('2026-11-26T14:20:00Z', 8 * 3600)).toBeNull();
    expect(classStartAt('2026-11-26T14:20:00Z', 11 * 3600)).toBeNull();
  });

  it('early is negative, late is positive, and a partial minute late counts as late', () => {
    const start = '2026-11-26T14:30:00Z';
    expect(minutesVsClass('2026-11-26T14:05:00Z', start)).toBe(-25);
    expect(minutesVsClass('2026-11-26T14:36:00Z', start)).toBe(6);
    expect(minutesVsClass('2026-11-26T14:30:20Z', start)).toBe(1);
    expect(minutesVsClass(start, start)).toBe(0);
  });

  it('words', () => {
    expect(classTimingText(-25)).toBe('25 min before class');
    expect(classTimingText(6)).toBe('6 min late for class');
    expect(classTimingText(0)).toBe('Just as class starts');
  });
});

describe('backupText', () => {
  it('names the backup and what it costs (§2.4 item 2)', () => {
    const bus = scheduledBus(backup);
    expect(backupText({ bus, minutesLate: 6 })).toBe("Backup: 8:55, you'd be 6 min late");
    expect(backupText({ bus, minutesLate: 0 })).toBe('Backup: 8:55, still on time');
  });
});

describe('leaveCountdown', () => {
  const leave = '2026-11-26T13:32:00Z';
  it('counts down in minutes within the hour', () => {
    expect(leaveCountdown(leave, at('13:20'))).toEqual({
      label: 'Leave in',
      value: '12',
      unit: 'min',
    });
  });
  it('says leave now at and after the time', () => {
    expect(leaveCountdown(leave, at('13:32')).value).toBe('now');
    expect(leaveCountdown(leave, at('13:40')).value).toBe('now');
  });
  it('gives the clock time when more than an hour away', () => {
    expect(leaveCountdown(leave, at('12:00'))).toEqual({
      label: 'Leave at',
      value: '8:32',
      unit: 'a.m.',
    });
  });
});

describe('routeName', () => {
  it('drops LTC’s zero padding', () => {
    expect(routeName('02')).toBe('Route 2');
    expect(routeName('13')).toBe('Route 13');
    expect(routeName('0')).toBe('Route 0');
    expect(routeName('90X')).toBe('Route 90X');
  });
});

describe('calendarReason', () => {
  // The bundled file itself: the expected dates and names below are read off
  // data/campus/academic-calendar.json (2026-27), not from the code.
  const calendar = parseAcademicCalendar(
    JSON.parse(
      readFileSync(
        new URL('../../../../data/campus/academic-calendar.json', import.meta.url),
        'utf8',
      ),
    ),
  );
  const schedule = (over: Partial<ScheduleItem>) =>
    ScheduleItem.parse({
      id: '00000000-0000-4000-8000-0000000000c1',
      label: 'CALC 1000',
      building_code: 'NS',
      room: '145',
      weekdays: [1, 2, 3, 4, 5],
      start_secs: 9.5 * 3600,
      end_secs: 10.5 * 3600,
      first_date: '2026-09-01',
      last_date: '2027-12-31',
      ...over,
    });
  const weekdays = [schedule({})];
  const reason = (date: string, items: readonly ScheduleItem[] | undefined = weekdays) =>
    calendarReason(calendar, date, items);

  it('names the no-class day from the calendar (statutory holidays, study days)', () => {
    expect(reason('2026-09-07')).toBe('No classes today: Labour Day.'); // Monday
    expect(reason('2027-02-15')).toBe('No classes today: Family Day.'); // Monday
    expect(reason('2026-12-10')).toBe('No classes today: Study Day.'); // Thursday
  });

  it('reading week', () => {
    // Fall 2026 reading week is Oct 10–18; Oct 10–12 is Thanksgiving Weekend, which wins.
    expect(reason('2026-10-12')).toBe('No classes today: Thanksgiving Weekend.');
    expect(reason('2026-10-13')).toBe('No classes today: reading week.'); // Tuesday
    expect(reason('2026-10-16')).toBe('No classes today: reading week.'); // Friday
    expect(reason('2027-02-16')).toBe('No classes today: reading week.'); // Winter, Tuesday
  });

  it('exam period, for classes only: an exam that day still plans', () => {
    expect(reason('2026-12-15')).toBe('No classes today: Mid-year examination period.');
    expect(reason('2027-04-12')).toBe('No classes today: Final examination period.');
    expect(reason('2026-12-15', [schedule({ kind: 'exam' })])).toBeNull();
  });

  it('between terms', () => {
    expect(reason('2026-12-28')).toBe('No classes today: between terms.'); // Monday
    expect(reason('2027-05-03')).toBeNull(); // Summer 2027 classes start
    expect(reason('2027-04-30')).toBe('No classes today: Final examination period.');
  });

  it('a class day says nothing, up to the first and last days of classes', () => {
    expect(reason('2026-09-09')).toBeNull(); // Fall classes start (Wednesday)
    expect(reason('2026-10-19')).toBeNull(); // Monday after reading week
    expect(reason('2026-12-09')).toBeNull(); // last day of Fall classes
    expect(reason('2026-11-26')).toBeNull();
  });

  it('says nothing when no class meets that day anyway', () => {
    const thursdays = [schedule({ weekdays: [4] })];
    expect(reason('2026-10-13', thursdays)).toBeNull(); // reading week, but a Tuesday
    expect(reason('2026-10-15', thursdays)).toBe('No classes today: reading week.');
    // The class's own dates: it has ended before the exams.
    expect(reason('2026-12-15', [schedule({ last_date: '2026-12-09' })])).toBeNull();
    expect(reason('2026-10-13', [schedule({ exdates: ['2026-10-13'] })])).toBeNull();
    expect(calendarReason(calendar, '2026-10-13', undefined)).toBeNull(); // not loaded yet
  });

  it('says nothing on a date the calendar does not cover (the planner plans normally)', () => {
    expect(reason('2026-08-31')).toBeNull(); // before Labour Day 2026
    expect(reason('2027-08-18')).toBeNull(); // after the last summer exam
    expect(reason('2027-08-17')).toBe('No classes today: Summer Day: Examinations.');
  });
});
