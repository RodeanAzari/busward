import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  alertsScreen,
  channels,
  LEAVE_ALERTS_CHANNEL,
  permissionFrom,
  projectIdFrom,
  type Permission,
} from './setup';

describe('Android channels (CLAUDE.md §5.4)', () => {
  // The server names the channel on every push; a channel the app never created means Android
  // drops the alert into a fallback channel at the wrong importance.
  const notifier = readFileSync(
    new URL('../../../server/src/notify/notifier.ts', import.meta.url),
    'utf8',
  );
  const serverChannel = (name: string) =>
    new RegExp(`export const ${name} = '([^']+)'`).exec(notifier)?.[1];

  it('creates exactly the two channels the server sends to', () => {
    expect(channels.map((c) => c.id).sort()).toEqual(
      [serverChannel('LEAVE_CHANNEL'), serverChannel('DIGEST_CHANNEL')].sort(),
    );
  });

  it('"Leave alerts" is high importance; the other channel is default importance', () => {
    const byId = new Map(channels.map((c) => [c.id, c]));
    expect(byId.get('leave-alerts')).toMatchObject({ name: 'Leave alerts', importance: 'high' });
    expect(byId.get('digests')?.importance).toBe('default');
    expect(LEAVE_ALERTS_CHANNEL).toBe(serverChannel('LEAVE_CHANNEL'));
  });

  it('every channel has a user-visible name and description', () => {
    for (const c of channels) {
      expect(c.name.trim()).not.toBe('');
      expect(c.description.trim()).not.toBe('');
    }
  });
});

describe('permissionFrom', () => {
  const answer = (
    status: 'granted' | 'denied' | 'undetermined',
    granted: boolean,
    iosStatus?: number,
  ) =>
    permissionFrom({
      status,
      granted,
      ...(iosStatus !== undefined && { ios: { status: iosStatus } }),
    });

  it('maps the three system states', () => {
    expect(answer('granted', true)).toBe('granted');
    expect(answer('undetermined', false)).toBe('undetermined');
    expect(answer('denied', false)).toBe('denied');
  });

  it('counts iOS provisional and ephemeral authorisation as allowed', () => {
    expect(answer('denied', false, 3)).toBe('granted');
    expect(answer('denied', false, 4)).toBe('granted');
    expect(answer('denied', false, 1)).toBe('denied');
    expect(answer('undetermined', false, 0)).toBe('undetermined');
  });
});

describe('alertsScreen', () => {
  const ui = (
    permission: Permission | null,
    over: Partial<Parameters<typeof alertsScreen>[0]> = {},
  ) => alertsScreen({ permission, asking: false, token: 'idle', test: 'idle', ...over });

  it('shows no buttons until the permission state is known', () => {
    expect(ui(null)).toMatchObject({ primary: null, notNow: false, test: false });
  });

  it('before an answer: Allow and Not now; no test alert, which could not appear', () => {
    expect(ui('undetermined')).toMatchObject({
      primary: 'allow',
      notNow: true,
      test: false,
      deniedNote: false,
    });
  });

  it('while the system prompt is up, Allow is busy and Not now is hidden', () => {
    expect(ui('undetermined', { asking: true })).toMatchObject({
      primary: 'allow',
      primaryBusy: true,
      notNow: false,
    });
  });

  it('allowed: Done and the test alert; no Allow, no Not now', () => {
    expect(ui('granted')).toMatchObject({
      primary: 'done',
      test: true,
      notNow: false,
      deniedNote: false,
      tokenRetry: false,
    });
  });

  it('denied: still finishes setup, one gentle line, never Allow again, no test alert', () => {
    expect(ui('denied')).toEqual({
      primary: 'done',
      primaryBusy: false,
      notNow: false,
      test: false,
      deniedNote: true,
      tokenRetry: false,
      testNote: null,
    });
  });

  it('offers a retry only when the push token failed to reach the server', () => {
    expect(ui('granted', { token: 'failed' }).tokenRetry).toBe(true);
    expect(ui('granted', { token: 'registering' }).tokenRetry).toBe(false);
    expect(ui('granted', { token: 'registered' }).tokenRetry).toBe(false);
    // No EAS project (H3, development builds): nothing the student can fix, so nothing shown.
    expect(ui('granted', { token: 'unavailable' }).tokenRetry).toBe(false);
  });

  it('reports the test alert result', () => {
    expect(ui('granted', { test: 'sent' }).testNote).toBe('sent');
    expect(ui('granted', { test: 'failed' }).testNote).toBe('failed');
    expect(ui('granted').testNote).toBeNull();
  });
});

describe('projectIdFrom', () => {
  const id = '0f9a8d71-3c3e-4a5e-9d0b-2b6f2f6c1e11';

  it('is null when the build has no EAS project (H3)', () => {
    expect(projectIdFrom({})).toBeNull();
    expect(projectIdFrom({ easConfig: null, expoConfig: { extra: {} } })).toBeNull();
    expect(projectIdFrom({ expoConfig: { extra: { apiBaseUrl: 'https://x.test' } } })).toBeNull();
  });

  it('reads EAS config first, then extra.eas.projectId', () => {
    expect(projectIdFrom({ easConfig: { projectId: id } })).toBe(id);
    expect(projectIdFrom({ expoConfig: { extra: { eas: { projectId: id } } } })).toBe(id);
  });

  it('ignores a value that is not a UUID', () => {
    expect(projectIdFrom({ easConfig: { projectId: 'not-a-uuid' } })).toBeNull();
    expect(
      projectIdFrom({ easConfig: { projectId: '' }, expoConfig: { extra: { eas: {} } } }),
    ).toBeNull();
  });
});
