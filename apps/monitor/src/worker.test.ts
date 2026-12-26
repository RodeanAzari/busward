import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckState } from './alert-state.ts';
import worker, { Monitor } from './worker.ts';

// The rules come from DECISIONS 2026-12-08: the server every minute, the feeds every 5 minutes,
// an alert after two failures in a row. A student misses a bus if nobody hears of an outage, and
// founders stop reading a monitor that emails for every blip.

type Answer = number | 'timeout';
const UNHEALTHY = '{"status":"unhealthy","realtime":"down","static":"ok"}';

let server: Answer;
let feeds: Answer;
let calls: string[];
let mails: { from: string; to: string; subject: string; text: string }[];
let mailWorks: boolean;
let minute: number;
let run: () => Promise<void>;

beforeEach(() => {
  server = 200;
  feeds = 200;
  calls = [];
  mails = [];
  mailWorks = true;
  minute = 0;
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', async (url: string) => {
    calls.push(url);
    const answer = url === 'https://api.test/v1/health' ? server : feeds;
    if (answer === 'timeout') throw new DOMException('timed out', 'TimeoutError');
    // A 204 may not have a body; with one, the Response itself would throw.
    const body = answer === 200 ? '{"status":"ok"}' : answer === 204 ? null : UNHEALTHY;
    return new Response(body, { status: answer });
  });
  const saved = new Map<string, CheckState>();
  const env = {
    API_URL: 'https://api.test',
    ALERT_TO: 'founder@example.test',
    EMAIL: {
      send: async (mail: (typeof mails)[number]) => {
        if (!mailWorks) throw new Error('mail service down');
        mails.push(mail);
      },
    },
    MONITOR: {
      // A new object each time: nothing may be remembered outside storage.
      getByName: () => ({
        fetch: (url: string) =>
          new Monitor(
            {
              storage: {
                get: async (key) => saved.get(key),
                put: async (key, value) => void saved.set(key, value),
              },
            },
            env,
          ).fetch(new Request(url)),
      }),
    },
  };
  run = () => worker.scheduled({ scheduledTime: minute++ * 60_000 }, env);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const runs = async (n: number) => {
  for (let i = 0; i < n; i++) await run();
};
const subjects = () => mails.map((m) => m.subject);

describe('uptime monitor', () => {
  it('sends nothing while all is well, and asks for the feeds every 5 minutes', async () => {
    await runs(11);
    expect(mails).toEqual([]);
    expect(calls.filter((u) => u.endsWith('/v1/health'))).toHaveLength(11);
    expect(calls.filter((u) => u.endsWith('/v1/health/feeds'))).toHaveLength(3); // 0, 5, 10
  });

  it('one failure is a blip: no email', async () => {
    server = 503;
    await run();
    server = 200;
    await run();
    server = 503;
    await run();
    expect(mails).toEqual([]);
  });

  it.each<Answer>([500, 503, 404, 301, 204, 'timeout'])(
    'emails once on the second failure in a row (%s), then once on recovery',
    async (answer) => {
      server = answer;
      await run();
      expect(mails).toEqual([]);
      await run();
      expect(subjects()).toEqual(['Floki: the server is down']);
      await runs(60);
      expect(mails).toHaveLength(1);
      server = 200;
      await runs(3);
      expect(subjects()).toEqual(['Floki: the server is down', 'Floki: the server is back']);
      server = answer;
      await runs(2);
      expect(mails).toHaveLength(3);
    },
  );

  it('writes to the founders from our domain, with what the server answered', async () => {
    feeds = 503;
    await runs(6);
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({
      from: 'monitor@floki.ca',
      to: 'founder@example.test',
      subject: 'Floki: a London Transit feed needs a look',
    });
    expect(mails[0]?.text).toContain(`HTTP 503 ${UNHEALTHY}`);
  });

  it('a server outage is one email, not a feeds email too', async () => {
    server = 'timeout';
    feeds = 'timeout';
    await runs(20);
    expect(subjects()).toEqual(['Floki: the server is down']);
  });

  it('tries again next minute when the email could not be sent', async () => {
    server = 503;
    await run();
    mailWorks = false;
    await expect(run()).rejects.toThrow('mail service down');
    mailWorks = true;
    await runs(5);
    expect(subjects()).toEqual(['Floki: the server is down']);
  });
});
