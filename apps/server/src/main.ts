import { setTimeout as sleep } from 'node:timers/promises';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createPool, pingDatabase } from './db/client.ts';
import { decodeTripUpdates, type TripUpdatesFeed } from '@bustle/gtfs/rt';
import { decodeAlerts, type AlertsFeed } from '@bustle/gtfs/rt-alerts';
import { createFeedLogger } from './feeds/feed-logger.ts';
import { feedAgeSeconds, initialPollerState, runPoller } from './feeds/poller.ts';
import { LTC_FEEDS, pollerUserAgent } from './feeds/sources.ts';
import { currentFeedVersion } from './feeds/static-loader.ts';
import { dbArchive, refreshStaticFeed } from './feeds/static-refresh.ts';
import { runDaily } from './jobs/daily.ts';
import { systemClock } from '@bustle/shared';

const config = loadConfig(process.env);
const pool = createPool(config.DATABASE_URL);
const tripUpdatesState = initialPollerState<TripUpdatesFeed>();
const alertsState = initialPollerState<AlertsFeed>();

const app = buildApp({
  pool,
  clock: systemClock,
  checkDatabase: () => pingDatabase(pool),
  staticFeedVersion: async () => (await currentFeedVersion(pool, systemClock))?.feedVersion ?? null,
  realtimeFeedAgeSeconds: () =>
    config.POLLER_ENABLED ? feedAgeSeconds(tripUpdatesState, systemClock) : null,
  currentAlerts: () => alertsState.latest,
  logger: {
    level: config.LOG_LEVEL,
    redact: ['req.headers.authorization'],
  },
});

pool.on('error', (err) => {
  app.log.error({ err }, 'idle database client error');
});

const stopPolling = new AbortController();
const pollers: Promise<void>[] = [];
if (config.POLLER_ENABLED && config.POLLER_CONTACT !== undefined) {
  const log = app.log.child({ worker: 'poller' });
  const feedLogger = createFeedLogger(pool, log);
  const common = {
    fetcher: fetch,
    clock: systemClock,
    userAgent: pollerUserAgent(config.POLLER_CONTACT),
    log,
  };
  const sleepUnlessStopped = (ms: number, signal: AbortSignal) =>
    sleep(ms, undefined, { signal }).catch(() => undefined);
  const crash = (err: unknown) => {
    // pollOnce never throws, so this is a bug; fail loud rather than run without a poller.
    app.log.fatal({ err }, 'poller stopped unexpectedly');
    process.exit(1);
  };
  pollers.push(
    runPoller(
      tripUpdatesState,
      {
        ...common,
        name: 'trip updates',
        url: LTC_FEEDS.tripUpdates,
        decode: decodeTripUpdates,
        onFeed: (feed) => feedLogger.onTripUpdates(feed),
      },
      stopPolling.signal,
      sleepUnlessStopped,
    ).catch(crash),
    runPoller(
      alertsState,
      {
        ...common,
        name: 'alerts',
        url: LTC_FEEDS.alerts,
        decode: decodeAlerts,
        onFeed: () => Promise.resolve(),
      },
      stopPolling.signal,
      sleepUnlessStopped,
    ).catch(crash),
  );
  log.info('real-time pollers started');

  // §4.1: refresh the static feed daily at 03:30 Toronto, and once now so a fresh server has
  // a schedule. A feed that fails validation is archived, not loaded; the old one stays live.
  const refresh = async () => {
    const result = await refreshStaticFeed({
      db: pool,
      fetcher: fetch,
      archive: dbArchive(pool),
      clock: systemClock,
      userAgent: common.userAgent,
    });
    if (result.status === 'invalid') {
      log.error({ sha256: result.sha256 }, 'static feed failed validation; previous version kept');
    } else {
      log.info({ ...result }, 'static feed refresh');
    }
  };
  pollers.push(
    refresh()
      .catch((err: unknown) => {
        log.error({ err }, 'static feed refresh at startup failed');
      })
      .then(() =>
        runDaily(
          'static feed refresh',
          Temporal.PlainTime.from('03:30'),
          refresh,
          { clock: systemClock, log, sleep: sleepUnlessStopped },
          stopPolling.signal,
        ),
      )
      .catch(crash),
  );
}

async function shutdown(signal: string): Promise<void> {
  app.log.info({ signal }, 'shutting down');
  stopPolling.abort();
  await Promise.all(pollers);
  await app.close();
  await pool.end();
}
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ port: config.PORT, host: config.HOST });
