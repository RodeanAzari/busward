import { MissedResponse, SkipPlanResponse } from '@busward/shared';
import { describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '../api/errors';
import { sendFeedback } from '../api/feedback';
import { addSkip, getSkips, removeSkip } from '../api/schedule';
import { exportMyData, pause } from '../api/settings-api';
import { getAlerts, getDepartures } from '../api/stops';
import { getPlanVehicle, getTripVehicle } from '../api/vehicle';
import { formatClock } from '../today/time';
import { backup, CAMPUS, HOME, ITEM_ID, PLAN_ID, primary, RETURN_ID } from '../today/fixtures';
import { createDemoClient } from './client';
import { ANCHOR, BACKUP_BUS, BUS, demoRecording, OTHER_STOP } from './fixtures';
import { demoShift } from './shift';

// The demo client answers every route the screens use from the shifted recording, and never
// throws at a screen except as the real client would (a rejected ApiClientError).

const MIN = 60_000;
/** The viewer: Monday 2026-12-07, 10:00 Toronto (15:00Z), 11 days after the recording. */
const START = Date.parse('2026-12-07T15:00:00Z');
const SHIFT = demoShift(ANCHOR, START);
const moved = (iso: string) => new Date(Date.parse(iso) + SHIFT).toISOString();

function setup(startMs = START) {
  let now = startMs;
  const onLeave = vi.fn();
  const shift = demoShift(ANCHOR, startMs);
  const api = createDemoClient({
    data: demoRecording(),
    now: () => now,
    shift: () => shift,
    onLeave,
    newId: () => '3b241101-e2bb-4255-8caf-4136c566a962',
  });
  return {
    api,
    onLeave,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('demo client: Today', () => {
  it('answers with the first frame, moved to the viewer’s day and time', async () => {
    const { api } = setup();
    const today = await api.getToday();
    expect(today.date).toBe('2026-12-07');
    const [outbound] = today.commutes;
    expect(outbound?.leave_at).toBe(moved(primary.leave_at));
    expect(formatClock(outbound?.leave_at ?? '')).toBe('10:12');
    expect(outbound?.primary?.legs[0]?.service_date).toBe('2026-12-07');
    expect(outbound?.monitor).toBeUndefined();
  });

  it('follows the frames as the viewer’s clock runs, and keeps the last', async () => {
    const { api, advance } = setup();
    advance(2 * MIN);
    expect((await api.getToday()).commutes[0]?.monitor?.phase).toBe('HEADS_UP_SENT');
    advance(10 * MIN);
    expect((await api.getToday()).commutes[0]?.monitor?.phase).toBe('LEAVE_SENT');
    advance(5 * 3600_000);
    expect((await api.getToday()).commutes[0]?.monitor?.phase).toBe('LEAVE_SENT');
  });

  it('keeps today’s date the viewer’s Toronto date across midnight', async () => {
    // Started 23:58 Monday Dec 7 Toronto.
    const { api, advance } = setup(Date.parse('2026-12-08T04:58:00Z'));
    expect((await api.getToday()).date).toBe('2026-12-07');
    advance(5 * MIN);
    const after = await api.getToday();
    expect(after.date).toBe('2026-12-08');
    expect(after.commutes).toHaveLength(2);
  });

  it('gives a viewer in another zone Toronto’s date', async () => {
    const saved = process.env.TZ;
    process.env.TZ = 'Asia/Tokyo';
    try {
      // 09:00 Thursday Dec 3 in Tokyo = 19:00 Wednesday Dec 2 in Toronto.
      const { api } = setup(Date.parse('2026-12-03T09:00:00+09:00'));
      const today = await api.getToday();
      expect(today.date).toBe('2026-12-02');
      expect(formatClock(today.commutes[0]?.leave_at ?? '')).toBe('7:12');
    } finally {
      process.env.TZ = saved;
    }
  });
});

describe('demo client: other reads', () => {
  it('answers departures from the frame, and an unknown stop with none (not live)', async () => {
    const { api } = setup();
    const home = await getDepartures(api, HOME);
    expect(home.departures[0]?.expected_at).toBe(moved('2026-11-26T13:41:00Z'));
    expect(home.departures[0]?.service_date).toBe('2026-12-07');
    const other = await getDepartures(api, OTHER_STOP);
    expect(other).toMatchObject({ realtime: 'unavailable', departures: [] });
  });

  it('answers alerts for the routes asked about only', async () => {
    const { api } = setup();
    const answer = await getAlerts(api, ['02']);
    expect(answer.alerts.map((a) => a.id)).toEqual(['a1']);
    expect(answer.alerts[0]?.starts_at).toBe(moved('2026-11-26T11:00:00Z'));
  });

  it('answers setup reads, with the class moved to the viewer’s day', async () => {
    const { api } = setup();
    expect((await api.getPlaces()).places[0]?.stop_id).toBe(HOME);
    expect((await api.getStops()).stops).toHaveLength(2);
    const [shown] = (await api.getScheduleItems()).items;
    expect(shown?.weekdays).toEqual([1]);
    expect(shown?.start_secs).toBe(11 * 3600 + 10 * 60);
    expect((await api.getSettings()).paused_until).toBeNull();
  });

  it('refuses export the way the server refuses an unknown route', async () => {
    const { api } = setup();
    await expect(exportMyData(api)).rejects.toMatchObject({ kind: 'http', code: 'not_in_demo' });
  });
});

describe('demo client: the bus on the map', () => {
  const leg = {
    trip_id: BUS,
    service_date: '2026-12-07',
    from_stop_id: HOME,
    to_stop_id: CAMPUS,
  };

  it('answers the map with the recorded bus and its route, moved to the viewer’s time', async () => {
    const { api } = setup();
    const answer = await getTripVehicle(api, leg);
    expect(answer.trip?.path.map((p) => p.stop_id)).toEqual([HOME, CAMPUS]);
    expect(answer.trip?.service_date).toBe('2026-12-07');
    expect(answer.vehicle?.status).toBe('on_this_trip');
    expect(answer.progress?.stops_away).toBe(3);
    expect(answer.progress?.departure?.at).toBe(moved('2026-11-26T13:40:00Z'));
  });

  it('ages the position by the time since its frame', async () => {
    const { api, advance } = setup();
    expect((await getTripVehicle(api, leg)).vehicle?.age_seconds).toBe(10);
    advance(45_000);
    expect((await getTripVehicle(api, leg)).vehicle?.age_seconds).toBe(55);
  });

  it('stops claiming a live bus 120 s after the last frame (§4.1), and keeps the route', async () => {
    const { api, advance } = setup();
    advance(14 * MIN); // the last frame is at 12 min
    expect((await getTripVehicle(api, leg)).vehicle).not.toBeNull();
    advance(1000);
    const after = await getTripVehicle(api, leg);
    expect(after.vehicle).toBeNull();
    expect(after.progress?.departure?.live).toBe(false);
    expect(after.progress?.stops_away).toBeNull();
    expect(after.trip?.path).toHaveLength(2);
  });

  it('"Where’s my bus" follows Today: the backup’s bus after "I missed it"', async () => {
    const { api } = setup();
    const before = await getPlanVehicle(api, PLAN_ID);
    expect(before).toMatchObject({ plan_id: PLAN_ID, trip: { trip_id: BUS } });
    await api.reportMissed(PLAN_ID);
    expect((await getPlanVehicle(api, PLAN_ID)).trip?.trip_id).toBe(BACKUP_BUS);
  });

  it('refuses a bus, a commute or a trip home it has no answer for, as the server does', async () => {
    const { api } = setup();
    const refused = { kind: 'http', status: 404 };
    await expect(getTripVehicle(api, { ...leg, trip_id: '1' })).rejects.toMatchObject(refused);
    await expect(getPlanVehicle(api, ITEM_ID)).rejects.toMatchObject(refused);
    await expect(getPlanVehicle(api, RETURN_ID)).rejects.toMatchObject(refused);
  });
});

describe('demo client: writes stay in memory', () => {
  it('skipping today’s commute skips the class today, and undo brings it back', async () => {
    const { api } = setup();
    const answer = SkipPlanResponse.parse(await api.skipPlan(PLAN_ID));
    expect(answer.skips).toEqual([{ date: '2026-12-07', item_id: ITEM_ID }]);
    expect((await api.getToday()).commutes[0]?.state).toBe('SKIPPED');
    expect((await getSkips(api)).skips).toHaveLength(1);
    await removeSkip(api, { date: '2026-12-07', item_id: ITEM_ID });
    expect((await api.getToday()).commutes[0]?.state).toBe('PLANNED');
  });

  it('a whole-day skip from Schedule skips both trips; a return skip only itself', async () => {
    const { api } = setup();
    expect((await api.skipPlan(RETURN_ID)).skips).toEqual([]);
    expect((await api.getToday()).commutes.map((c) => c.state)).toEqual(['PLANNED', 'SKIPPED']);
    await addSkip(api, { date: '2026-12-07' });
    expect((await api.getToday()).commutes.map((c) => c.state)).toEqual(['SKIPPED', 'SKIPPED']);
  });

  it('"I missed it" promotes the backup, as the server re-plans', async () => {
    const { api, advance } = setup();
    advance(2 * MIN); // the monitor has started
    const answer = MissedResponse.parse(await api.reportMissed(PLAN_ID));
    expect(answer).toEqual({ id: PLAN_ID, state: 'REPLANNED', leave_at: moved(backup.leave_at) });
    const m = (await api.getToday()).commutes[0]?.monitor;
    expect(m?.primary.leave_at).toBe(moved(backup.leave_at));
    expect(m?.backup).toBeNull();
  });

  it('"I missed it" before the monitor starts uses the plan’s backup', async () => {
    const { api } = setup();
    const answer = await api.reportMissed(PLAN_ID);
    expect(answer.state).toBe('REPLANNED');
    expect((await api.getToday()).commutes[0]?.leave_at).toBe(moved(backup.leave_at));
  });

  it('an unknown commute is a 404, not a crash', async () => {
    const { api } = setup();
    const error = await api
      .reportMissed('00000000-0000-4000-8000-000000000000')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiClientError);
    expect(error).toMatchObject({ status: 404 });
  });

  it('keeps places, classes, settings and pause', async () => {
    const { api } = setup();
    await api.putPlaces({ places: [{ stop_id: OTHER_STOP, walk_minutes: 6 }] });
    expect((await api.getPlaces()).places).toEqual([
      { stop_id: OTHER_STOP, walk_minutes: 6, label: null },
    ]);

    const input = {
      label: 'BIO 1001',
      building_code: 'WSC',
      weekdays: [2],
      start_secs: 13 * 3600,
      end_secs: 14 * 3600,
      first_date: '2026-09-08',
      last_date: '2026-12-08',
    };
    const created = await api.createScheduleItem(input);
    expect((await api.getScheduleItems()).items.map((i) => i.label)).toEqual([
      'CALC 1000',
      'BIO 1001',
    ]);
    await api.updateScheduleItem(created.id, { ...input, label: 'BIO 1002' });
    await api.deleteScheduleItem(ITEM_ID);
    expect((await api.getScheduleItems()).items.map((i) => i.label)).toEqual(['BIO 1002']);

    const settings = await api.putSettings({
      arrive_buffer_min: 15,
      heads_up_min: 10,
      home_gap_min: 180,
      quiet_hours: null,
      show_class_names: true,
    });
    expect(settings.arrive_buffer_min).toBe(15);
    expect((await pause(api, '2026-12-10')).paused_until).toBe('2026-12-10');
    expect((await api.getSettings()).arrive_buffer_min).toBe(15);
  });

  it('takes a "Was this alert right?" answer, and checks it as the server would', async () => {
    const { api } = setup();
    await expect(sendFeedback(api, { plan_id: PLAN_ID, verdict: 'bus_full' })).resolves.toBe(
      undefined,
    );
    // Straight to the demo's own route, past the client's check in sendFeedback.
    const bad = { plan_id: PLAN_ID, verdict: 'maybe' };
    await expect(
      api.request({ method: 'POST', path: '/v1/feedback', body: bad }),
    ).rejects.toMatchObject({ kind: 'invalid_request' });
  });

  it('rejects an invalid write as the real client does, without sending anything', async () => {
    const { api } = setup();
    await expect(api.putPlaces({ places: [{ stop_id: '' }] })).rejects.toMatchObject({
      kind: 'invalid_request',
    });
  });

  it('"Delete my data" leaves the demo; the push token goes nowhere', async () => {
    const { api, onLeave } = setup();
    await api.putPushToken({ push_token: 'ExponentPushToken[x]', platform: 'ios' });
    await api.deleteDevice();
    expect(onLeave).toHaveBeenCalledOnce();
  });
});
