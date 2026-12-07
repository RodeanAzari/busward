import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { getDepartures } from '../api/stops';
import { occursOn } from '../schedule/week';
import { formatClock } from '../today/time';
import { classStartAt } from '../today/view-model';
import { demoAlertMessage } from './alert-text';
import { loadDemoData } from './bundle';
import bundled from './demo-data.json';
import { createDemoMode } from './demo-mode';
import { fireTestAlert } from './test-alert';

// The bundled recording, end to end through demo mode: what a reviewer sees, for viewers at
// different times and in different zones.

const real = loadDemoData(bundled);
if (real === null) throw new Error('bundled demo data refused');
const data = real;

async function viewer(startIso: string) {
  let now = Date.parse(startIso);
  const demoMode = createDemoMode({ queryClient: new QueryClient(), now: () => now });
  await demoMode.enter(data);
  const api = demoMode.client();
  if (api === null) throw new Error('not in the demo');
  return {
    demoMode,
    api,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

async function checkConsistent(
  api: NonNullable<ReturnType<ReturnType<typeof createDemoMode>['client']>>,
  date: string,
) {
  const today = await api.getToday();
  expect(today.date).toBe(date);
  const [commute] = today.commutes;
  const [item] = (await api.getScheduleItems()).items;
  if (commute === undefined || item === undefined) throw new Error('no commute or class');
  // Today's "class at" line and backup lateness need the class time to match the commute.
  expect(classStartAt(commute.target_at, item.start_secs)).not.toBeNull();
  return { today, commute, item };
}

describe('the bundled demo', () => {
  it('the test alert carries "I missed it" for a commute the demo knows (§5.3)', async () => {
    // The recorded leave-now push had the button; its plan id must be the demo's outbound
    // commute, or a tap would 404 in the demo client instead of re-planning Today.
    const message = demoAlertMessage(data.messages);
    expect(message?.kind).toBe('leave_now');
    expect(message?.missed_action).toBe(true);
    const { api } = await viewer('2026-12-08T14:00:00Z');
    const outbound = (await api.getToday()).commutes.find((c) => c.kind === 'outbound');
    expect(message?.plan_id).toBe(outbound?.id);
    expect((await api.reportMissed(message?.plan_id ?? '')).state).toBe('REPLANNED');
    // The heads-up was recorded without it.
    expect(data.messages.find((m) => m.kind === 'heads_up')?.missed_action).toBe(false);
  });

  it('a viewer on a weekday morning sees the commute just ahead, on today’s Schedule tab', async () => {
    // 9:00 Tuesday Dec 8 Toronto.
    const { api } = await viewer('2026-12-08T14:00:00Z');
    const { commute, item } = await checkConsistent(api, '2026-12-08');
    expect(formatClock(commute.leave_at ?? '')).toBe('9:05');
    expect(item.weekdays).toEqual([2]);
    expect(occursOn(item, '2026-12-08')).toBe(true);
    const home = await getDepartures(api, 'DUNDADE2');
    expect(home.departures.length).toBeGreaterThan(0);
    expect(home.departures[0]?.service_date).toBe('2026-12-08');
  });

  it('a viewer in Tokyo gets Toronto’s date and clock', async () => {
    const saved = process.env.TZ;
    process.env.TZ = 'Asia/Tokyo';
    try {
      // 10:00 Wednesday Dec 9 in Tokyo = 20:00 Tuesday Dec 8 in Toronto.
      const { api } = await viewer('2026-12-09T10:00:00+09:00');
      const { commute, item } = await checkConsistent(api, '2026-12-08');
      expect(formatClock(commute.leave_at ?? '')).toBe('8:05');
      expect(occursOn(item, '2026-12-08')).toBe(true);
    } finally {
      process.env.TZ = saved;
    }
  });

  it('a demo started just before midnight Toronto keeps showing its commute after midnight', async () => {
    // 23:55 Tuesday Dec 8 Toronto: the class (52 min 46 s after the anchor) is at 0:47 Wednesday.
    const { api, advance } = await viewer('2026-12-09T04:55:00Z');
    const { item } = await checkConsistent(api, '2026-12-08');
    expect(item.weekdays).toEqual([3]);
    expect(occursOn(item, '2026-12-09')).toBe(true);
    advance(10 * 60_000);
    const after = await api.getToday();
    expect(after.date).toBe('2026-12-09');
    expect(after.commutes).toHaveLength(data.frames[0]?.today.commutes.length ?? -1);
  });

  it('"Send test alert now" shows the leave-now moment, and the alert agrees with Today', async () => {
    const { api, demoMode } = await viewer('2026-12-08T14:00:00Z');
    const message = demoAlertMessage(data.messages);
    if (message === null) throw new Error('no alert');
    const result = await fireTestAlert(
      { message, jumpTo: (at) => demoMode.jumpTo(at), notify: () => Promise.resolve() },
      true,
    );
    const m = (await api.getToday()).commutes[0]?.monitor;
    expect(m?.phase).toBe('LEAVE_SENT');
    const backupDeparts = m?.forecast.backup?.departs_at ?? '';
    expect(result?.text.body).toContain(`backup ${formatClock(backupDeparts)}`);
    expect(result?.text.body).toBe(
      'Route 2 in 11 min from Dundas at Adelaide WB · backup 9:33 (17 min late)',
    );
  });
});
