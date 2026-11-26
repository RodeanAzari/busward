import { describe, expect, it } from 'vitest';
import {
  DATE,
  at,
  backup,
  item,
  monitorOf,
  outbound,
  primary,
  timetableForecast,
} from './fixtures';
import { liveWords, tripTimeline } from './trip';
import { backupText, viewCommute } from './view-model';

// What Today and the trip screens show for the bus, from GET /v1/today's `monitor` (schema
// TodayMonitor; DECISIONS.md 2026-11-26). The rules, from CLAUDE.md:
// - §5.3: leave_at = predicted departure − walk − 1 min; the screen shows the monitor's own
//   forecast, so it says what the push says.
// - §5.5: never present a scheduled time as live; without the monitor, the plan's timetable.
// - A re-plan (cancelled bus, "I missed it") switches the watched bus: show the new one.
// - §2.4 item 2: the backup names its time and what it costs against the class start.
// Fixture: class 9:30 (14:30Z); plan leaves 8:32, Route 2 at 8:40, at the building 9:05.

const t = (hhmm: string) => `${DATE}T${hhmm}:00Z`;
const view = (c: Parameters<typeof viewCommute>[0], now = at('13:20')) =>
  viewCommute(c, [item], now);
const pill = (v: ReturnType<typeof view>) => (v.bus === null ? null : liveWords(v.bus.live));

/** Route 2 at 8:43 instead of 8:40: leave 8:35, at the building 9:08. */
const late3 = timetableForecast(primary, {
  departs_at: t('13:43'),
  leave_at: t('13:35'),
  door_arrival_at: t('14:08'),
  time_source: 'live',
  scheduled_reason: null,
});

describe('before the monitor starts (or an older server)', () => {
  it('shows the plan’s timetabled times, labelled scheduled', () => {
    for (const c of [outbound(), outbound({ monitor: null })]) {
      const v = view(c);
      expect(v.bus).toMatchObject({
        option: primary,
        leaveAt: primary.leave_at,
        departsAt: t('13:40'),
        doorArrivalAt: primary.door_arrival_at,
        live: { kind: 'scheduled' },
      });
      expect(pill(v)).toBe('Scheduled · no live data');
      expect(v.backup).toMatchObject({ bus: { option: backup }, minutesLate: 0 });
      // No feed claim either way until the monitor reports one.
      expect(v.feed).toBeNull();
    }
  });
});

describe('with the monitor', () => {
  it('a live forecast moves leave, departure and arrival, and says how late', () => {
    const v = view(outbound({ monitor: monitorOf({ forecast: { primary: late3 } }) }));
    expect(v.bus).toMatchObject({
      leaveAt: t('13:35'),
      departsAt: t('13:43'),
      doorArrivalAt: t('14:08'),
      live: { kind: 'live', delaySecs: 180 },
    });
    expect(pill(v)).toBe('Live · 3 min late');
    expect(v.feed).toBe('live');
  });

  it('an early bus moves the leave time earlier (§5.3)', () => {
    const early = timetableForecast(primary, {
      departs_at: t('13:36'),
      leave_at: t('13:28'),
      door_arrival_at: t('14:01'),
      time_source: 'live',
      scheduled_reason: null,
    });
    const v = view(outbound({ monitor: monitorOf({ forecast: { primary: early } }) }));
    expect(v.bus?.leaveAt).toBe(t('13:28'));
    expect(v.bus?.live).toEqual({ kind: 'live', delaySecs: -240 });
    expect(pill(v)).toBe('Live · 4 min early');
  });

  it('a timetabled forecast is scheduled, whatever the reason, and never live', () => {
    for (const reason of ['no_live_data', 'feed_stale', 'feed_unavailable']) {
      const f = timetableForecast(primary, { scheduled_reason: reason });
      const stale = reason === 'no_live_data' ? {} : { realtime_as_of: null };
      const v = view(outbound({ monitor: monitorOf({ forecast: { primary: f, ...stale } }) }));
      expect(v.bus?.live).toEqual({ kind: 'scheduled' });
      expect(pill(v)).toBe('Scheduled · no live data');
      expect(v.feed).toBe(reason === 'no_live_data' ? 'live' : 'not_live');
    }
  });

  it('says what is wrong with the bus: cancelled, skipped, transfer, already left', () => {
    const cases = [
      ['canceled', 'scheduled', 'cancelled', 'Cancelled'],
      ['skipped', 'scheduled', 'skipped', 'Not stopping here'],
      // A transfer breaks on a later bus; the first can still have a live time.
      ['transfer', 'live', 'transfer', 'Transfer won’t connect'],
      ['passed', 'scheduled', 'passed', 'Already left your stop'],
    ] as const;
    for (const [problem, source, kind, words] of cases) {
      const f = timetableForecast(primary, {
        problem,
        time_source: source,
        scheduled_reason: source === 'live' ? null : 'no_live_data',
      });
      const v = view(outbound({ monitor: monitorOf({ forecast: { primary: f } }) }));
      expect(v.bus?.live).toEqual({ kind });
      expect(pill(v)).toBe(words);
    }
  });

  it('after a re-plan shows the bus the monitor is watching, not the plan’s first pick', () => {
    // The 8:40 was cancelled; the monitor switched to the 8:55, now live 2 min late.
    const switched = monitorOf({
      phase: 'REPLANNED',
      told: { leave_at: t('13:49'), trip_id: '2314126' },
      primary: backup,
      backup: null,
      forecast: {
        primary: timetableForecast(backup, {
          departs_at: t('13:57'),
          leave_at: t('13:49'),
          door_arrival_at: t('14:22'),
          time_source: 'live',
          scheduled_reason: null,
        }),
        backup: null,
      },
    });
    const v = view(outbound({ state: 'REPLANNED', monitor: switched }), at('13:41'));
    expect(v.status).toBe('upcoming');
    expect(v.bus?.option).toBe(switched.primary);
    expect(v.bus?.option.legs[0]?.trip_id).toBe('2314126');
    expect(v.bus).toMatchObject({ departsAt: t('13:57'), leaveAt: t('13:49') });
    expect(v.bus?.live).toEqual({ kind: 'live', delaySecs: 120 });
    expect(v.backup).toBeNull();
  });

  it('a forecast for another bus than the one watched is not used', () => {
    const wrong = { ...late3, trip_id: '9999999' };
    const v = view(outbound({ monitor: monitorOf({ forecast: { primary: wrong } }) }));
    expect(v.bus).toMatchObject({ departsAt: t('13:40'), live: { kind: 'scheduled' } });
  });

  it('the backup uses its forecast, and its cost is measured against class start', () => {
    // Backup 8:55 running 12 min late: 9:07, at the building 9:32 for a 9:30 class.
    const backupLate = timetableForecast(backup, {
      departs_at: t('14:07'),
      leave_at: t('13:59'),
      door_arrival_at: t('14:32'),
      time_source: 'live',
      scheduled_reason: null,
    });
    const v = view(outbound({ monitor: monitorOf({ forecast: { backup: backupLate } }) }));
    expect(v.backup?.bus.departsAt).toBe(t('14:07'));
    expect(v.backup?.minutesLate).toBe(2);
    if (v.backup === null) throw new Error('no backup');
    expect(backupText(v.backup)).toBe("Backup: 9:07, you'd be 2 min late");
  });

  it('a backup that no longer works is not offered (as in the push)', () => {
    const cancelled = timetableForecast(backup, { problem: 'canceled' });
    const v = view(outbound({ monitor: monitorOf({ forecast: { backup: cancelled } }) }));
    expect(v.backup).toBeNull();
  });

  it('EXPIRED from the monitor shows no bus even if the plan row has not caught up', () => {
    const v = view(outbound({ state: 'HEADS_UP_SENT', monitor: monitorOf({ phase: 'EXPIRED' }) }));
    expect(v.status).toBe('expired');
    expect(v.bus).toBeNull();
    expect(v.canReportMissed).toBe(false);
  });

  it('stays up until the forecast arrival, not the timetabled one', () => {
    const c = outbound({
      state: 'DONE',
      monitor: monitorOf({ phase: 'DONE', forecast: { primary: late3 } }),
    });
    // Timetabled arrival 9:05 (14:05Z) has passed; the live one, 9:08, has not.
    expect(view(c, at('14:06')).status).toBe('upcoming');
    expect(view(c, at('14:08')).status).toBe('finished');
  });

  it('the trip timeline leaves, boards and arrives on the forecast', () => {
    const v = view(outbound({ monitor: monitorOf({ forecast: { primary: late3 } }) }));
    if (v.bus === null) throw new Error('no bus');
    const rows = tripTimeline(v, v.bus, () => undefined);
    expect(rows.map((r) => r.time)).toEqual(['8:35', '8:43', '9:01', '9:08']);
    expect(rows[1]?.detail).toBe('your stop · Live · 3 min late');
    // The stop in between is the timetable's, and says so.
    expect(rows[2]?.detail).toBe('timetable time');
    expect(rows[3]?.detail).toBe('22 min before class');
  });
});
