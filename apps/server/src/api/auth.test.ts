import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hashSecret, issueSecret, secretMatches } from './auth.ts';

describe('issueSecret', () => {
  it('embeds the device id and 256 random bits, and returns the SHA-256 of the whole secret', () => {
    const { deviceId, secret, secretHash } = issueSecret();
    const [id, random] = secret.split('.');
    expect(id).toBe(deviceId);
    expect(Buffer.from(random ?? '', 'base64url')).toHaveLength(32);
    expect(secretHash).toBe(createHash('sha256').update(secret).digest('hex'));
    expect(secretHash).not.toContain(random);
  });

  it('never repeats', () => {
    const secrets = new Set(Array.from({ length: 200 }, () => issueSecret().secret));
    expect(secrets.size).toBe(200);
  });
});

describe('secretMatches', () => {
  const { secret, secretHash } = issueSecret();

  it('accepts the secret it was issued for', () => {
    expect(secretMatches(secret, secretHash)).toBe(true);
  });

  it('rejects a secret differing in one character', () => {
    const last = secret.at(-1) === 'A' ? 'B' : 'A';
    expect(secretMatches(secret.slice(0, -1) + last, secretHash)).toBe(false);
  });

  it('rejects when the stored hash is malformed or empty instead of throwing', () => {
    expect(secretMatches(secret, '')).toBe(false);
    expect(secretMatches(secret, 'abcd')).toBe(false);
  });

  it('does not accept the stored hash itself as the secret', () => {
    expect(secretMatches(secretHash, secretHash)).toBe(false);
    expect(hashSecret(secret)).toBe(secretHash);
  });
});
