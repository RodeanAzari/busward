import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.ts';

const url = 'postgres://u:p@localhost:5432/db';

describe('loadConfig', () => {
  it('applies defaults', () => {
    expect(loadConfig({ DATABASE_URL: url })).toEqual({
      DATABASE_URL: url,
      PORT: 3000,
      HOST: '0.0.0.0',
      LOG_LEVEL: 'info',
    });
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
