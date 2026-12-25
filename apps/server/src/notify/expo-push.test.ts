import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../feeds/capture.ts';
import {
  createExpoPush,
  EXPO_RECEIPTS_URL,
  EXPO_SEND_URL,
  ExpoRequestError,
  MAX_IDS_PER_RECEIPTS,
  type ExpoMessage,
} from './expo-push.ts';

// Response shapes follow Expo's documented examples (sending-notifications, 2026-11-25).

type Reply = Response | Error | ((body: unknown) => Response);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function scripted(replies: Reply[]) {
  const calls: { url: string; init: RequestInit; body: unknown }[] = [];
  const fetcher: Fetcher = (url, init) => {
    const body: unknown = JSON.parse(typeof init.body === 'string' ? init.body : '');
    calls.push({ url, init, body });
    const next = replies.shift();
    if (next === undefined) return Promise.reject(new Error('script exhausted'));
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(typeof next === 'function' ? next(body) : next);
  };
  return { fetcher, calls };
}

const msg = (n: number): ExpoMessage => ({
  to: `ExponentPushToken[t${String(n)}]`,
  title: 'Leave now',
  body: `Route 2 in ${String(n)} min`,
});
/** Expo's reply to a batch: one ok ticket per message, ids derived from the token. */
const okTickets = (body: unknown) =>
  json({
    data: (body as ExpoMessage[]).map((m) => ({ status: 'ok', id: `id-${m.to}` })),
  });

describe('Expo push client', () => {
  it('posts JSON to the send endpoint with the access token and a timeout signal', async () => {
    const { fetcher, calls } = scripted([okTickets]);
    const push = createExpoPush({ fetcher, accessToken: 'secret-token' });
    const tickets = await push.send([msg(1)]);
    expect(tickets).toEqual([{ status: 'ok', id: 'id-ExponentPushToken[t1]' }]);
    const call = calls[0];
    expect(call?.url).toBe(EXPO_SEND_URL);
    expect(call?.init.method).toBe('POST');
    expect(call?.init.headers).toMatchObject({
      Authorization: 'Bearer secret-token',
      'Content-Type': 'application/json',
    });
    expect(call?.init.signal).toBeInstanceOf(AbortSignal);
    expect(call?.body).toEqual([msg(1)]);
  });

  it('sends no Authorization header when no token is configured', async () => {
    const { fetcher, calls } = scripted([okTickets]);
    await createExpoPush({ fetcher }).send([msg(1)]);
    expect(call0Headers(calls)).not.toHaveProperty('Authorization');
  });

  it('splits 250 messages into batches of 100, 100, 50 and keeps tickets in order', async () => {
    const { fetcher, calls } = scripted([okTickets, okTickets, okTickets]);
    const messages = Array.from({ length: 250 }, (_, i) => msg(i));
    const tickets = await createExpoPush({ fetcher }).send(messages);
    expect(calls.map((c) => (c.body as unknown[]).length)).toEqual([100, 100, 50]);
    expect(tickets).toHaveLength(250);
    expect(tickets[249]).toEqual({ status: 'ok', id: 'id-ExponentPushToken[t249]' });
    expect(tickets[100]).toEqual({ status: 'ok', id: 'id-ExponentPushToken[t100]' });
  });

  it('returns the per-message error code and never Expo’s message text (it can hold the token)', async () => {
    const { fetcher } = scripted([
      json({
        data: [
          { status: 'ok', id: 'a' },
          {
            status: 'error',
            message: '"ExponentPushToken[t2]" is not a registered push notification recipient',
            details: { error: 'DeviceNotRegistered' },
          },
          { status: 'error', message: 'something odd' },
        ],
      }),
    ]);
    const tickets = await createExpoPush({ fetcher }).send([msg(1), msg(2), msg(3)]);
    expect(tickets).toEqual([
      { status: 'ok', id: 'a' },
      { status: 'error', error: 'DeviceNotRegistered' },
      { status: 'error', error: 'unknown' },
    ]);
    expect(JSON.stringify(tickets)).not.toContain('ExponentPushToken');
  });

  it.each([
    ['HTTP 500', json({ errors: [{ code: 'INTERNAL', message: 'x' }] }, 500), 'http_500'],
    ['HTTP 429', json({ errors: [{ code: 'TOO_MANY_REQUESTS', message: 'x' }] }, 429), 'http_429'],
    ['malformed JSON', new Response('{not json', { status: 200 }), 'bad_response'],
    ['a body without data', json({ errors: [] }), 'bad_response'],
    ['a ticket without an id', json({ data: [{ status: 'ok' }] }), 'bad_response'],
    ['the wrong number of tickets', json({ data: [] }), 'bad_response'],
    ['a network error', new TypeError('fetch failed'), 'network'],
    ['a timeout', new DOMException('timed out', 'TimeoutError'), 'timeout'],
  ] as const)(
    'a failed send request (%s) fails every message in the batch',
    async (_, reply, code) => {
      const { fetcher } = scripted([reply]);
      const tickets = await createExpoPush({ fetcher }).send([msg(1), msg(2)]);
      expect(tickets).toEqual([
        { status: 'error', error: code },
        { status: 'error', error: code },
      ]);
    },
  );

  it('a failed batch does not stop later batches, or lose earlier tickets', async () => {
    const { fetcher } = scripted([okTickets, json({}, 503), okTickets]);
    const tickets = await createExpoPush({ fetcher }).send(
      Array.from({ length: 201 }, (_, i) => msg(i)),
    );
    expect(tickets[0]).toEqual({ status: 'ok', id: 'id-ExponentPushToken[t0]' });
    expect(tickets[150]).toEqual({ status: 'error', error: 'http_503' });
    expect(tickets[200]).toEqual({ status: 'ok', id: 'id-ExponentPushToken[t200]' });
  });

  it('an empty send makes no request', async () => {
    const { fetcher, calls } = scripted([]);
    expect(await createExpoPush({ fetcher }).send([])).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  describe('receipts', () => {
    it('fetches receipts by id and returns ok, error codes, and omits missing ids', async () => {
      const { fetcher, calls } = scripted([
        json({
          data: {
            a: { status: 'ok' },
            b: {
              status: 'error',
              message: 'The recipient device is not registered with FCM.',
              details: { error: 'DeviceNotRegistered' },
            },
          },
        }),
      ]);
      const receipts = await createExpoPush({ fetcher }).getReceipts(['a', 'b', 'c']);
      expect(calls[0]?.url).toBe(EXPO_RECEIPTS_URL);
      expect(calls[0]?.body).toEqual({ ids: ['a', 'b', 'c'] });
      expect([...receipts]).toEqual([
        ['a', { status: 'ok' }],
        ['b', { status: 'error', error: 'DeviceNotRegistered' }],
      ]);
    });

    it('asks for at most 1000 ids per request', async () => {
      const empty = () => json({ data: {} });
      const { fetcher, calls } = scripted([empty, empty, empty]);
      await createExpoPush({ fetcher }).getReceipts(
        Array.from({ length: 2001 }, (_, i) => String(i)),
      );
      expect(calls.map((c) => (c.body as { ids: string[] }).ids.length)).toEqual([1000, 1000, 1]);
    });

    it.each([
      ['HTTP 500', json({}, 500), 'http_500'],
      ['malformed JSON', new Response('nope', { status: 200 }), 'bad_response'],
      ['an unknown status', json({ data: { a: { status: 'maybe' } } }), 'bad_response'],
    ] as const)('throws on %s, so the caller retries later', async (_, reply, code) => {
      const { fetcher } = scripted([reply]);
      const err = await createExpoPush({ fetcher })
        .getReceipts(['a'])
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ExpoRequestError);
      expect((err as ExpoRequestError).code).toBe(code);
    });
  });
});

describe('answers are read with a size cap (security review F11)', () => {
  it('stops reading an oversized answer instead of buffering it', async () => {
    const chunk = new Uint8Array(64 * 1024).fill(0x20); // spaces: valid JSON padding
    let sent = 0;
    const huge = new Response(
      new ReadableStream<Uint8Array>({
        pull(c) {
          // Ends after 8 MB with a valid answer, so a client without a cap would accept it.
          if (sent >= 8 * 1024 * 1024) {
            c.enqueue(new TextEncoder().encode('{"data":[{"status":"ok","id":"a"}]}'));
            c.close();
            return;
          }
          sent += chunk.byteLength;
          c.enqueue(chunk);
        },
      }),
    );
    const { fetcher } = scripted([huge]);
    expect(await createExpoPush({ fetcher }).send([msg(1)])).toEqual([
      { status: 'error', error: 'bad_response' },
    ]);
    expect(sent).toBeLessThan(2 * 1024 * 1024);
  });

  it('still accepts a full answer: 1,000 receipts, each with a long error', async () => {
    const ids = Array.from({ length: MAX_IDS_PER_RECEIPTS }, (_, i) => String(i).padStart(36, '0'));
    const receipt = {
      status: 'error',
      message: 'x'.repeat(300),
      details: {
        error: 'DeviceNotRegistered',
        expoPushToken: `ExponentPushToken[${'x'.repeat(22)}]`,
      },
    };
    const { fetcher } = scripted([
      json({ data: Object.fromEntries(ids.map((id) => [id, receipt])) }),
    ]);
    expect((await createExpoPush({ fetcher }).getReceipts(ids)).size).toBe(MAX_IDS_PER_RECEIPTS);
  });
});

function call0Headers(calls: { init: RequestInit }[]): unknown {
  return calls[0]?.init.headers;
}
