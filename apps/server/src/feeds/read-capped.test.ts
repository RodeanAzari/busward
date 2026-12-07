import { describe, expect, it } from 'vitest';
import { BodyTooLargeError, readBodyCapped } from './read-capped.ts';

const CAP = 100;
const bytes = (n: number) => new Uint8Array(n).map((_, i) => i % 251);

/** A body sent in chunks with no content-length, as a server streaming it would. */
function streamed(total: number, chunk = 7): { res: Response; pulled: () => number } {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (sent >= total) {
        c.close();
        return;
      }
      const n = Math.min(chunk, total - sent);
      c.enqueue(new Uint8Array(n).map((_, i) => (sent + i) % 251));
      sent += n;
    },
  });
  return { res: new Response(body), pulled: () => sent };
}

describe('readBodyCapped', () => {
  it('returns a body exactly at the cap, byte for byte', async () => {
    const body = bytes(CAP);
    const res = new Response(body, { headers: { 'content-length': String(CAP) } });
    expect(await readBodyCapped(res, CAP)).toEqual(body);
  });

  it('refuses a body one byte over the cap that declares its length, without reading it', async () => {
    const big = streamed(CAP + 1);
    const res = new Response(big.res.body, { headers: { 'content-length': String(CAP + 1) } });
    await expect(readBodyCapped(res, CAP)).rejects.toBeInstanceOf(BodyTooLargeError);
    // At most the one chunk the stream queues ahead on its own.
    expect(big.pulled()).toBeLessThanOrEqual(7);
  });

  it('with no content-length: a streamed body at the cap passes, one byte over fails', async () => {
    const atCap = streamed(CAP);
    expect(atCap.res.headers.get('content-length')).toBeNull();
    expect(await readBodyCapped(atCap.res, CAP)).toEqual(bytes(CAP));

    await expect(readBodyCapped(streamed(CAP + 1).res, CAP)).rejects.toBeInstanceOf(
      BodyTooLargeError,
    );
  });

  it('stops reading an endless body soon after the cap', async () => {
    const endless = streamed(Number.MAX_SAFE_INTEGER, 10);
    await expect(readBodyCapped(endless.res, CAP)).rejects.toBeInstanceOf(BodyTooLargeError);
    // Read up to the chunk that crossed the cap (plus one the stream may have queued ahead).
    expect(endless.pulled()).toBeLessThanOrEqual(CAP + 20);
  });

  it('a content-length that understates the body is still capped by counting', async () => {
    const res = new Response(bytes(CAP + 1), { headers: { 'content-length': '10' } });
    await expect(readBodyCapped(res, CAP)).rejects.toBeInstanceOf(BodyTooLargeError);
  });

  it('an empty body is returned empty (callers decide whether that is an error)', async () => {
    expect(await readBodyCapped(new Response(null), CAP)).toEqual(new Uint8Array(0));
    expect(await readBodyCapped(new Response(new Uint8Array(0)), CAP)).toEqual(new Uint8Array(0));
  });

  it('says only the cap in its message, nothing from the body', () => {
    expect(new BodyTooLargeError(CAP).message).toBe('response body over 100 bytes');
  });
});
