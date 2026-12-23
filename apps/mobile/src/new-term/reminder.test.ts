import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { academicCalendar } from '../campus/calendar';
import type { ResponseLike } from '../notifications/missed-action';
import { LEAVE_ALERTS_CHANNEL, UPDATES_CHANNEL, type Permission } from '../notifications/setup';
import {
  createNewTermTapHandler,
  createTermReminder,
  DEFAULT_TAP,
  isNewTermTap,
  NEW_TERM_REMINDER_ID,
  newTermBody,
  reminderContent,
} from './reminder';
import { termToRemind } from './rule';

const reminder = termToRemind({
  calendar: academicCalendar,
  items: [],
  now: Date.parse('2026-12-15T12:00:00-05:00'),
});
if (reminder === null) throw new Error('no reminder for winter 2027');

const flush = () => new Promise((r) => setTimeout(r, 0));

/** A stand-in for the phone's scheduler: one slot per identifier, as both systems keep. */
function phone(permission: Permission = 'granted') {
  const state = { permission, scheduled: null as number | null, log: [] as string[] };
  const keeper = createTermReminder({
    permission: () => Promise.resolve(state.permission),
    schedule: (r) => {
      state.log.push('schedule');
      state.scheduled = r.at;
      return Promise.resolve();
    },
    cancel: () => {
      state.log.push('cancel');
      state.scheduled = null;
      return Promise.resolve();
    },
  });
  return { state, keeper };
}

describe('createTermReminder', () => {
  it('schedules the reminder when notifications are allowed', async () => {
    const { state, keeper } = phone();
    await keeper.sync(reminder);
    expect(state.scheduled).toBe(reminder.at);
  });

  it('cancels it once there is nothing to remind of (the new timetable was imported)', async () => {
    const { state, keeper } = phone();
    await keeper.sync(reminder);
    await keeper.sync(null);
    expect(state.scheduled).toBeNull();
  });

  it.each(['denied', 'undetermined'] as const)(
    'never schedules with permission %s, and clears an earlier one',
    async (permission) => {
      const { state, keeper } = phone();
      await keeper.sync(reminder);
      state.permission = permission;
      await keeper.sync(reminder);
      expect(state.log).toEqual(['schedule', 'cancel']);
    },
  );

  it('a cancel (Delete my data) is not undone by a schedule still under way', async () => {
    // The permission answer comes late: without ordering, the schedule would land after the cancel.
    let answer: (p: Permission) => void = () => undefined;
    const log: string[] = [];
    const keeper = createTermReminder({
      permission: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
      schedule: () => Promise.resolve(void log.push('schedule')),
      cancel: () => Promise.resolve(void log.push('cancel')),
    });
    const sync = keeper.sync(reminder);
    const cancel = keeper.cancel();
    await flush();
    answer('granted');
    await Promise.all([sync, cancel]);
    expect(log).toEqual(['schedule', 'cancel']);
  });

  it('reports a failure to its caller and still runs the next call', async () => {
    const cancel = vi.fn(() => Promise.resolve());
    const keeper = createTermReminder({
      permission: () => Promise.resolve('granted'),
      schedule: () => Promise.reject(new Error('no channel')),
      cancel,
    });
    await expect(keeper.sync(reminder)).rejects.toThrow('no channel');
    await keeper.cancel();
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe('the notification', () => {
  it('names the term and its first class day, and no course (lock screen, §5.4)', () => {
    expect(reminderContent(reminder)).toEqual({
      title: 'New term, new timetable',
      body: 'Taking classes in Winter 2027? They start Monday, January 4. Import your new timetable to keep getting leave alerts.',
      data: { kind: 'new_term' },
    });
  });

  it('the card says "started" after the first class day', () => {
    expect(newTermBody({ term: reminder.term, started: true })).toContain(
      'They started Monday, January 4.',
    );
  });

  it('native.ts schedules it under the one identifier, on the updates channel (§5.4)', () => {
    // native.ts loads React Native, so it cannot run here; it is read as source.
    const source = readFileSync(new URL('../notifications/native.ts', import.meta.url), 'utf8');
    const start = source.indexOf('export async function scheduleNewTermReminder');
    const body = source.slice(start, source.indexOf('\n}\n', start));
    expect(start).toBeGreaterThan(-1);
    expect(body).toContain('identifier: NEW_TERM_REMINDER_ID');
    expect(body).toContain('channelId: UPDATES_CHANNEL');
    expect(body).toContain('SchedulableTriggerInputTypes.DATE');
    expect(UPDATES_CHANNEL).not.toBe(LEAVE_ALERTS_CHANNEL);
  });
});

const tap = (
  over: { action?: string; id?: string; data?: unknown; date?: number } = {},
): ResponseLike => ({
  actionIdentifier: over.action ?? DEFAULT_TAP,
  notification: {
    date: over.date ?? 1_798_905_600_000,
    request: {
      identifier: over.id ?? NEW_TERM_REMINDER_ID,
      content: { data: 'data' in over ? over.data : { kind: 'new_term' } },
    },
  },
});

describe('a tap on it (untrusted input, §10.2)', () => {
  it('uses the action id expo-notifications gives a plain tap', () => {
    const emitter = readFileSync(
      new URL(
        '../../node_modules/expo-notifications/build/NotificationsEmitter.js',
        import.meta.url,
      ),
      'utf8',
    );
    expect(/DEFAULT_ACTION_IDENTIFIER = '([^']+)'/.exec(emitter)?.[1]).toBe(DEFAULT_TAP);
  });

  it('opens the import', () => {
    expect(isNewTermTap(tap())).toBe(true);
  });

  it.each([
    ['another notification', { id: 'leave-now-1' }],
    ['a button', { action: 'missed' }],
    ['no data', { data: undefined }],
    ['data that is not an object', { data: 'new_term' }],
    ['another kind', { data: { kind: 'leave_now' } }],
    ['no kind', { data: {} }],
  ])('ignores %s', (_, over) => {
    expect(isNewTermTap(tap(over))).toBe(false);
  });

  it('opens once when the same tap arrives twice, and again for a later reminder', () => {
    const open = vi.fn();
    const handle = createNewTermTapHandler(open);
    handle(tap());
    handle(tap());
    expect(open).toHaveBeenCalledTimes(1);
    handle(tap({ date: 1_809_000_000_000 }));
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('an ignored response does not use up the real tap', () => {
    const open = vi.fn();
    const handle = createNewTermTapHandler(open);
    handle(tap({ data: {} }));
    handle(tap());
    expect(open).toHaveBeenCalledTimes(1);
  });
});
