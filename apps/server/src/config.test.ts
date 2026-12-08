import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.ts';

const url = 'postgres://u:p@localhost:5432/db';

describe('loadConfig', () => {
  it('applies defaults', () => {
    const { FEED_QUIET_HOURS, ...rest } = loadConfig({ DATABASE_URL: url });
    expect(rest).toEqual({
      DATABASE_URL: url,
      PORT: 3000,
      HOST: '0.0.0.0',
      LOG_LEVEL: 'info',
      POLLER_ENABLED: false,
      TRUST_FLY_CLIENT_IP: false,
    });
    expect(FEED_QUIET_HOURS?.start.toString()).toBe('02:00:00');
    expect(FEED_QUIET_HOURS?.end.toString()).toBe('05:30:00');
  });

  it('quiet hours can be changed or turned off, and a bad value fails at start-up', () => {
    expect(
      loadConfig({
        DATABASE_URL: url,
        FEED_QUIET_HOURS: '01:00-06:00',
      }).FEED_QUIET_HOURS?.end.toString(),
    ).toBe('06:00:00');
    expect(loadConfig({ DATABASE_URL: url, FEED_QUIET_HOURS: 'off' }).FEED_QUIET_HOURS).toBeNull();
    expect(() => loadConfig({ DATABASE_URL: url, FEED_QUIET_HOURS: '2am-5am' })).toThrow(
      /FEED_QUIET_HOURS/,
    );
  });

  it('only the exact string "true" trusts the Fly-Client-IP header', () => {
    expect(loadConfig({ DATABASE_URL: url, TRUST_FLY_CLIENT_IP: 'true' }).TRUST_FLY_CLIENT_IP).toBe(
      true,
    );
    expect(() => loadConfig({ DATABASE_URL: url, TRUST_FLY_CLIENT_IP: 'yes' })).toThrow(
      /TRUST_FLY_CLIENT_IP/,
    );
  });

  it('polling needs a contact email for the User-Agent (§4.1)', () => {
    expect(() => loadConfig({ DATABASE_URL: url, POLLER_ENABLED: 'true' })).toThrow(
      /POLLER_CONTACT/,
    );
    expect(
      loadConfig({ DATABASE_URL: url, POLLER_ENABLED: 'true', POLLER_CONTACT: 'ops@example.com' })
        .POLLER_ENABLED,
    ).toBe(true);
  });

  it('only the exact string "true" turns polling on', () => {
    expect(() => loadConfig({ DATABASE_URL: url, POLLER_ENABLED: '1' })).toThrow(/POLLER_ENABLED/);
  });

  it('fails naming the missing key', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
  });

  it('never echoes a bad value (it may be a secret)', () => {
    let message = '';
    try {
      loadConfig({ DATABASE_URL: 'hunter2-not-a-url' });
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    expect(message).toMatch(/DATABASE_URL/);
    expect(message).not.toContain('hunter2');
  });

  it('rejects an out-of-range port', () => {
    expect(() => loadConfig({ DATABASE_URL: url, PORT: '70000' })).toThrow(/PORT/);
  });
});
