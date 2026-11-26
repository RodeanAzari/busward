import { setTimeout as sleep } from 'node:timers/promises';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createPool, pingDatabase } from './db/client.ts';
import { createFeedLogger } from './feeds/feed-logger.ts';
import { feedAgeSeconds, initialPollerState, runPoller } from './feeds/poller.ts';
import { pollerUserAgent } from './feeds/sources.ts';
import { currentFeedVersion } from './feeds/static-loader.ts';
import { systemClock } from '@bustle/shared';

const config = loadConfig(process.env);
const pool = createPool(config.DATABASE_URL);
const pollerState = initialPollerState();

const app = buildApp({
  pool,
  clock: systemClock,
  checkDatabase: () => pingDatabase(pool),
  staticFeedVersion: async () => (await currentFeedVersion(pool, systemClock))?.feedVersion ?? null,
  realtimeFeedAgeSeconds: () =>
    config.POLLER_ENABLED ? feedAgeSeconds(pollerState, systemClock) : null,
  logger: {
    level: config.LOG_LEVEL,
    redact: ['req.headers.authorization'],
  },
});

pool.on('error', (err) => {
  app.log.error({ err }, 'idle database client error');
});

const stopPolling = new AbortController();
let poller: Promise<void> = Promise.resolve();
if (config.POLLER_ENABLED && config.POLLER_CONTACT !== undefined) {
  const log = app.log.child({ worker: 'poller' });
  const feedLogger = createFeedLogger(pool, log);
  poller = runPoller(
    pollerState,
    {
      fetcher: fetch,
      clock: systemClock,
      userAgent: pollerUserAgent(config.POLLER_CONTACT),
      log,
      onTripUpdates: (feed) => feedLogger.onTripUpdates(feed),
    },
    stopPolling.signal,
    (ms, signal) => sleep(ms, undefined, { signal }).catch(() => undefined),
  ).catch((err: unknown) => {
    // pollOnce never throws, so this is a bug; fail loud rather than run without a poller.
    app.log.fatal({ err }, 'poller stopped unexpectedly');
    process.exit(1);
  });
  log.info('real-time poller started');
}

async function shutdown(signal: string): Promise<void> {
  app.log.info({ signal }, 'shutting down');
  stopPolling.abort();
  await poller;
  await app.close();
  await pool.end();
}
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ port: config.PORT, host: config.HOST });
