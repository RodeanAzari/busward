// Emails the founders when the Floki server or an LTC feed is down (docs/SPEC.md §5.5). It reads
// only the two public health endpoints, so it never sees user data.

import { afterCheck, HEALTHY, type CheckState } from './alert-state.ts';

/** The parts of Cloudflare's runtime used here (their full types are a large dependency). */
interface Env {
  API_URL: string;
  /** Secret: a verified Email Routing destination address. */
  ALERT_TO: string;
  EMAIL: {
    send(mail: { from: string; to: string; subject: string; text: string }): Promise<unknown>;
  };
  MONITOR: { getByName(name: string): { fetch(url: string): Promise<Response> } };
}
interface ObjectState {
  storage: {
    get(key: string): Promise<CheckState | undefined>;
    put(key: string, value: CheckState): Promise<void>;
  };
}

const FROM = 'monitor@floki.ca';
const TIMEOUT_MS = 10_000;
const FEEDS_EVERY_MIN = 5;

const CHECKS = {
  server: {
    path: '/v1/health',
    down: 'Floki: the server is down',
    recovered: 'Floki: the server is back',
    help: 'No alerts go out while it is down. Look at https://fly.io/apps/bustle-api and its logs.',
  },
  feeds: {
    path: '/v1/health/feeds',
    down: 'Floki: a London Transit feed needs a look',
    recovered: 'Floki: the London Transit feeds are fine again',
    help: 'docs/SERVICES.md, "What a /v1/health/feeds alert means", says what to do for each answer.',
  },
} as const;

/** Healthy only on a 200 in time; `detail` says what came back instead. */
async function probe(url: string): Promise<{ ok: boolean; detail: string }> {
  try {
    const res = await fetch(url, {
      redirect: 'manual',
      headers: { 'user-agent': 'floki-monitor' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return {
      ok: res.status === 200,
      detail: `HTTP ${String(res.status)} ${(await res.text()).slice(0, 300)}`,
    };
  } catch (err) {
    return {
      ok: false,
      detail: err instanceof Error ? `${err.name}: ${err.message}` : 'no answer',
    };
  }
}

/** One instance holds the state, so each run sees what the last one saved. */
export class Monitor {
  private readonly storage: ObjectState['storage'];
  private readonly env: Env;

  constructor(ctx: ObjectState, env: Env) {
    this.storage = ctx.storage;
    this.env = env;
  }

  /** `?at=` is the time the run was scheduled for, in epoch milliseconds. */
  async fetch(request: Request): Promise<Response> {
    const minute = Math.floor(Number(new URL(request.url).searchParams.get('at')) / 60_000);
    const serverUp = await this.check('server');
    // With the server down the feeds check would fail too and say nothing new.
    if (serverUp && minute % FEEDS_EVERY_MIN === 0) await this.check('feeds');
    return new Response(null, { status: 204 });
  }

  private async check(name: keyof typeof CHECKS): Promise<boolean> {
    const { path, help, ...subjects } = CHECKS[name];
    const url = this.env.API_URL + path;
    const { ok, detail } = await probe(url);
    if (!ok) console.warn(`${name} check failed: ${detail}`);
    const before = (await this.storage.get(name)) ?? HEALTHY;
    const { state, email } = afterCheck(before, ok);
    if (email !== null) {
      // Sent before the state is saved: if sending throws, the next run tries again.
      await this.env.EMAIL.send({
        from: FROM,
        to: this.env.ALERT_TO,
        subject: subjects[email],
        text: `${url}\n${detail}\n${email === 'down' ? `\n${help}\n` : ''}`,
      });
    }
    if (state.fails !== before.fails || state.alerted !== before.alerted) {
      await this.storage.put(name, state);
    }
    return ok;
  }
}

export default {
  async scheduled(controller: { scheduledTime: number }, env: Env): Promise<void> {
    await env.MONITOR.getByName('main').fetch(
      `https://monitor/?at=${String(controller.scheduledTime)}`,
    );
  },
};
