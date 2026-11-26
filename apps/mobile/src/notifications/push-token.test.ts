import { describe, expect, it } from 'vitest';
import { createPushTokenSync, shouldSendToken, type PushTokenDeps } from './push-token';
import type { Permission } from './setup';

const PROJECT = '5b3c8f9e-2a41-4c7d-9e0f-1a2b3c4d5e6f';
const TOKEN_A = 'ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]';
const TOKEN_B = 'ExponentPushToken[bbbbbbbbbbbbbbbbbbbbbb]';
const DEVICE_1 = 'device-1-secret';
const DEVICE_2 = 'device-2-secret';

describe('shouldSendToken', () => {
  it('sends when nothing was sent this session', () => {
    expect(shouldSendToken({ token: TOKEN_A, device: DEVICE_1 }, null)).toBe(true);
  });

  it('skips the same token for the same device', () => {
    const sent = { token: TOKEN_A, device: DEVICE_1 };
    expect(shouldSendToken({ ...sent }, sent)).toBe(false);
  });

  it('sends when the platform issued a new token', () => {
    expect(
      shouldSendToken({ token: TOKEN_B, device: DEVICE_1 }, { token: TOKEN_A, device: DEVICE_1 }),
    ).toBe(true);
  });

  it('sends the same token again for a new device (a 401 replaced the old one)', () => {
    expect(
      shouldSendToken({ token: TOKEN_A, device: DEVICE_2 }, { token: TOKEN_A, device: DEVICE_1 }),
    ).toBe(true);
  });
});

/** A fake phone and server. Every call is recorded by name so tests can prove what never ran. */
function fakes(start: Partial<{ device: string | null; permission: Permission }> = {}) {
  const state = {
    device: start.device === undefined ? DEVICE_1 : start.device,
    permission: start.permission ?? 'granted',
    projectId: PROJECT as string | null,
    token: TOKEN_A,
    putFails: false,
  };
  const calls: string[] = [];
  const puts: { token: string; device: string | null }[] = [];
  const warnings: string[] = [];
  const deps: PushTokenDeps = {
    device: () => {
      calls.push('device');
      return Promise.resolve(state.device);
    },
    permission: () => {
      calls.push('permission');
      return Promise.resolve(state.permission);
    },
    projectId: () => {
      calls.push('projectId');
      return state.projectId;
    },
    expoToken: (projectId) => {
      calls.push('expoToken');
      expect(projectId).toBe(PROJECT);
      return Promise.resolve(state.token);
    },
    put: async (token) => {
      calls.push('put');
      await new Promise((r) => setTimeout(r, 1));
      if (state.putFails) throw new TypeError(`network down sending ${token}`);
      puts.push({ token, device: state.device });
    },
    warn: (m) => warnings.push(m),
  };
  return { state, calls, puts, warnings, sync: createPushTokenSync(deps) };
}

describe('refresh (app launch, device replaced)', () => {
  it('sends the token when alerts are allowed and the install has a device', async () => {
    const f = fakes();
    expect(await f.sync.refresh()).toBe('sent');
    expect(f.puts).toEqual([{ token: TOKEN_A, device: DEVICE_1 }]);
  });

  it('with no device secret reads nothing else: no permission check, no token, no request', async () => {
    const f = fakes({ device: null });
    expect(await f.sync.refresh()).toBe('no-device');
    expect(f.calls).toEqual(['device']);
  });

  it.each(['undetermined', 'denied'] as const)(
    'with permission %s never gets a token or sends',
    async (permission) => {
      const f = fakes({ permission });
      expect(await f.sync.refresh()).toBe('not-granted');
      expect(f.calls).not.toContain('expoToken');
      expect(f.calls).not.toContain('put');
    },
  );

  it('without an EAS project ID does nothing and warns once per session', async () => {
    const f = fakes();
    f.state.projectId = null;
    expect(await f.sync.refresh()).toBe('no-project');
    expect(await f.sync.refresh()).toBe('no-project');
    expect(await f.sync.register()).toBe('unavailable');
    expect(f.calls).not.toContain('expoToken');
    expect(f.warnings).toEqual(['No EAS project ID: push token not sent']);
  });

  it('does not send the same token for the same device twice in a session', async () => {
    const f = fakes();
    await f.sync.refresh();
    expect(await f.sync.refresh()).toBe('unchanged');
    expect(f.puts).toHaveLength(1);
  });

  it('sends again when the token changes', async () => {
    const f = fakes();
    await f.sync.refresh();
    f.state.token = TOKEN_B;
    expect(await f.sync.refresh()).toBe('sent');
    expect(f.puts.map((p) => p.token)).toEqual([TOKEN_A, TOKEN_B]);
  });

  it('sends again to a replacement device, which starts with no token', async () => {
    const f = fakes();
    await f.sync.refresh();
    f.state.device = DEVICE_2;
    expect(await f.sync.refresh()).toBe('sent');
    expect(f.puts).toEqual([
      { token: TOKEN_A, device: DEVICE_1 },
      { token: TOKEN_A, device: DEVICE_2 },
    ]);
  });

  it('never throws; a failed send warns with the error name only and is retried next time', async () => {
    const f = fakes();
    f.state.putFails = true;
    expect(await f.sync.refresh()).toBe('failed');
    expect(f.warnings).toEqual(['Push token refresh failed: TypeError']);
    expect(f.warnings.join()).not.toContain(TOKEN_A);
    f.state.putFails = false;
    expect(await f.sync.refresh()).toBe('sent');
  });

  it('overlapping refreshes (launch and a device replacement) send once, not twice', async () => {
    const f = fakes();
    const outcomes = await Promise.all([f.sync.refresh(), f.sync.refresh()]);
    expect(outcomes.sort()).toEqual(['sent', 'unchanged']);
    expect(f.puts).toHaveLength(1);
  });
});

describe('register (onboarding step 4)', () => {
  it('sends the token and reports it registered', async () => {
    const f = fakes();
    expect(await f.sync.register()).toBe('registered');
    expect(f.puts).toEqual([{ token: TOKEN_A, device: DEVICE_1 }]);
  });

  it('does not check permission itself: the student has just allowed alerts', async () => {
    const f = fakes();
    await f.sync.register();
    expect(f.calls).not.toContain('permission');
  });

  it('throws on failure so the screen can offer "Try again", and the retry sends', async () => {
    const f = fakes();
    f.state.putFails = true;
    await expect(f.sync.register()).rejects.toThrow(TypeError);
    f.state.putFails = false;
    expect(await f.sync.register()).toBe('registered');
    expect(f.puts).toHaveLength(1);
  });

  it('a launch refresh after onboarding sent the token does not send it again', async () => {
    const f = fakes();
    await f.sync.register();
    expect(await f.sync.refresh()).toBe('unchanged');
    expect(f.puts).toHaveLength(1);
  });

  it('a failed register does not block later refreshes', async () => {
    const f = fakes();
    f.state.putFails = true;
    await expect(f.sync.register()).rejects.toThrow();
    f.state.putFails = false;
    expect(await f.sync.refresh()).toBe('sent');
  });
});
