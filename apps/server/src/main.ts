import { setTimeout as sleep } from 'node:timers/promises';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createPool, pingDatabase } from './db/client.ts';
import { loggerOptions } from './log.ts';
import { decodeTripUpdates, type TripUpdatesFeed } from '@busward/gtfs/rt';
import { decodeAlerts, type AlertsFeed } from '@busward/gtfs/rt-alerts';
import { decodeVehiclePositions, type VehiclePositionsFeed } from '@busward/gtfs/rt-vehicles';
import { createFeedHealth } from './feeds/feed-health.ts';
import { createFeedLogger } from './feeds/feed-logger.ts';
import { feedAgeSeconds, initialPollerState, runPoller } from './feeds/poller.ts';
import { LTC_FEEDS, pollerUserAgent } from './feeds/sources.ts';
import { backfillShapes, currentFeedVersion } from './feeds/static-loader.ts';
import { dbArchive, refreshStaticFeed } from './feeds/static-refresh.ts';
import { runDaily } from './jobs/daily.ts';
import { rebuildReliability, rebuildReliabilityIfEmpty } from './jobs/reliability.ts';
import { enforceRetention } from './jobs/retention.ts';
import { carryOverCommutes } from './engine/carry-over.ts';
import { createPlanner } from './engine/planner.ts';
import { createServedTimetable } from './engine/served-timetable.ts';
import { createTimetables } from './engine/timetables.ts';
import { transitDate } from '@busward/shared';
import { systemClock } from '@busward/shared';
import { createExpoPush } from './notify/expo-push.ts';
import { createNotifier } from './notify/notifier.ts';
import { createMonitor } from './engine/monitor-loop.ts';
import { indexLive, NO_LIVE, type LiveIndex } from '@busward/gtfs/live';
import { isStale } from './feeds/poller.ts';
import { createCampusStops } from './engine/campus-stops.ts';
import {
  createWeatherSource,
  decodeWeather,
  ECCC_CITYPAGE_LONDON,
  WEATHER_DELAYS,
  type WeatherFeed,
} from './feeds/weather.ts';

const config = loadConfig(process.env);
const pool = createPool(config.DATABASE_URL);
const tripUpdatesState = initialPollerState<TripUpdatesFeed>();
const alertsState = initialPollerState<AlertsFeed>();
const vehiclesState = initialPollerState<VehiclePositionsFeed>();
const weatherState = initialPollerState<WeatherFeed>();

/** The latest Trip Updates, or null when there are none or they are stale (§5.5). */
const freshTripUpdates = () =>
  isStale(tripUpdatesState, systemClock) ? null : tripUpdatesState.latest;

// Planning runs in every process for on-change re-plans; the nightly run is in the polling one.
const plannerDeps = {
  pool,
  timetables: createTimetables(pool),
  // Data a person must fix (H5); planning goes on without it (DECISIONS 2026-12-04).
  campusStops: createCampusStops(undefined, (r) => {
    if (
      r.unmatchedOverrides.length > 0 ||
      r.buildingsWithoutStops.length > 0 ||
      r.staleWalks.length > 0
    ) {
      app.log.warn({ worker: 'planner', ...r }, 'campus stop data needs checking');
    }
  }),
  clock: systemClock,
  // §5.2 step 4: avoid stops LTC is skipping today; no fresh feed (§5.5) plans as before.
  servedTimetable: createServedTimetable(freshTripUpdates),
};
const planner = createPlanner(plannerDeps, {
  info: (obj, msg) => {
    app.log.info({ worker: 'planner', ...obj }, msg);
  },
  error: (obj, msg) => {
    app.log.error({ worker: 'planner', ...obj }, msg);
  },
});

// §5.5 ops alert: GET /v1/health/feeds for the uptime monitor, plus a log line on each change.
const feedHealth = createFeedHealth({
  clock: systemClock,
  startedAt: systemClock(),
  polling: config.POLLER_ENABLED,
  realtimeAgeSeconds: () => feedAgeSeconds(tripUpdatesState, systemClock),
  staticCoversToday: async () => (await currentFeedVersion(pool, systemClock)) !== null,
  quiet: config.FEED_QUIET_HOURS,
  log: {
    info: (obj, msg) => {
      app.log.info({ worker: 'feed-health', ...obj }, msg);
    },
    warn: (obj, msg) => {
      app.log.warn({ worker: 'feed-health', ...obj }, msg);
    },
    error: (obj, msg) => {
      app.log.error({ worker: 'feed-health', ...obj }, msg);
    },
  },
});
const FEED_HEALTH_CHECK_MS = 60_000;

// P2-5: the London forecast for the weather buffer; null (no buffer) until polled, or if stale.
const currentWeather = createWeatherSource({
  latest: () => weatherState.latest,
  clock: systemClock,
  log: {
    info: (obj, msg) => {
      app.log.info({ worker: 'weather', ...obj }, msg);
    },
    warn: (obj, msg) => {
      app.log.warn({ worker: 'weather', ...obj }, msg);
    },
  },
});

const app = buildApp({
  onUserDataChanged: (deviceId) => {
    planner.replan(deviceId).catch((err: unknown) => {
      app.log.error({ err, deviceId }, 're-plan after a change failed');
    });
  },
  pool,
  clock: systemClock,
  checkDatabase: () => pingDatabase(pool),
  staticFeedVersion: async () => (await currentFeedVersion(pool, systemClock))?.feedVersion ?? null,
  realtimeFeedAgeSeconds: () =>
    config.POLLER_ENABLED ? feedAgeSeconds(tripUpdatesState, systemClock) : null,
  feedHealth: () => feedHealth.check(),
  currentAlerts: () => alertsState.latest,
  currentTripUpdates: () => tripUpdatesState.latest,
  currentVehiclePositions: () => vehiclesState.latest,
  timetables: plannerDeps.timetables,
  campusStops: plannerDeps.campusStops,
  currentWeather,
  monitor: { missed: (deviceId, planId) => monitor.missed(deviceId, planId) },
  trustFlyClientIp: config.TRUST_FLY_CLIENT_IP,
  ...(config.MAP_DATA_DIR === undefined ? {} : { mapDataDir: config.MAP_DATA_DIR }),
  // Workers log through app.log too, so these options cover them (§10.4).
  logger: loggerOptions(config.LOG_LEVEL),
});

// The monitor (M5) sends through this; receipts are checked in the polling process below.
const notifier = createNotifier({
  pool,
  push: createExpoPush({ fetcher: fetch, accessToken: config.EXPO_ACCESS_TOKEN }),
  clock: systemClock,
  log: app.log.child({ worker: 'notifier' }),
});
const RECEIPT_CHECK_MS = 5 * 60_000;

// §5.3: live data for the monitor, indexed once per new feed; the schedule when stale (§5.5).
let liveCache: { feed: TripUpdatesFeed; index: LiveIndex } | null = null;
function currentLive(): LiveIndex {
  const feed = freshTripUpdates();
  if (feed === null) return NO_LIVE;
  if (liveCache?.feed !== feed) liveCache = { feed, index: indexLive(feed) };
  return liveCache.index;
}
// Built in every process so "I missed it" works; the 30 s loop runs in the polling process.
const monitor = createMonitor({
  ...plannerDeps,
  notifier,
  live: currentLive,
  weather: currentWeather,
  log: app.log.child({ worker: 'monitor' }),
});
const MONITOR_TICK_MS = 30_000;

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
    // The student's bus on the Map tab (GET /v1/plans/:id/vehicle); kept in memory only.
    runPoller(
      vehiclesState,
      {
        ...common,
        name: 'vehicle positions',
        url: LTC_FEEDS.vehiclePositions,
        decode: decodeVehiclePositions,
        onFeed: () => Promise.resolve(),
      },
      stopPolling.signal,
      sleepUnlessStopped,
    ).catch(crash),
  );
  // P2-5: ECCC's London forecast (feeds/weather.ts); optional, so a failure only logs.
  pollers.push(
    runPoller(
      weatherState,
      {
        ...common,
        log: app.log.child({ worker: 'weather' }),
        name: 'weather',
        url: ECCC_CITYPAGE_LONDON,
        decode: decodeWeather,
        onFeed: () => Promise.resolve(),
        delays: WEATHER_DELAYS,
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
    feedHealth.recordStaticRefresh(result.status === 'invalid' ? 'invalid' : 'ok');
    if (result.status === 'invalid') {
      log.error({ sha256: result.sha256 }, 'static feed failed validation; previous version kept');
    } else {
      log.info({ ...result }, 'static feed refresh');
    }
    if (result.status === 'loaded' && result.shapeProblems > 0) {
      log.warn(
        { sha256: result.sha256, problems: result.shapeProblems },
        'shapes.txt rejected; feed loaded without shapes (map draws stop lines)',
      );
    }
    // §4.1: trip IDs change between versions, so commutes under way are moved to the new ids and
    // the rest of today's plans are rebuilt.
    if (result.status === 'loaded' && result.activeVersionChanged) {
      await carryOverCommutes({ ...plannerDeps, log });
      await planner.planAll(transitDate(systemClock()));
    }
  };
  pollers.push(
    // Versions loaded before the shapes table (migration 0008) get their shapes from the
    // archive, once (DECISIONS 2026-12-08). New versions get them when they load.
    backfillShapes(pool)
      .then((result) => {
        if (result.rejected.length > 0) {
          log.warn(result, 'shapes backfill: some archived shapes.txt rejected');
        } else {
          log.info(result, 'shapes backfill');
        }
      })
      .catch((err: unknown) => {
        log.error({ err }, 'shapes backfill failed');
      }),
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
    // §5.2: plan everyone's day at 03:00 Toronto (before the 03:30 feed refresh).
    runDaily(
      'plan all devices',
      Temporal.PlainTime.from('03:00'),
      async () => {
        // Null: no fresh feed at 03:00, so skipped stops could not be avoided (§5.2 step 4).
        log.info({ liveTrips: freshTripUpdates()?.trips.length ?? null }, 'nightly planning');
        await planner.planAll(transitDate(systemClock()));
      },
      { clock: systemClock, log, sleep: sleepUnlessStopped },
      stopPolling.signal,
    ).catch(crash),
    // §9: enforce every retention period at 04:00 Toronto, after planning and the feed refresh.
    runDaily(
      'retention',
      Temporal.PlainTime.from('04:00'),
      async () => {
        log.info({ ...(await enforceRetention(pool, systemClock)) }, 'retention enforced');
      },
      { clock: systemClock, log, sleep: sleepUnlessStopped },
      stopPolling.signal,
    ).catch(crash),
    // P2-1: recount how late buses run, once now if never counted, then at 04:30 Toronto.
    rebuildReliabilityIfEmpty(pool, systemClock)
      .then((groups) => {
        if (groups !== null) log.info({ groups }, 'reliability counted at startup');
      })
      .catch((err: unknown) => {
        log.error({ err }, 'reliability count at startup failed');
      })
      .then(() =>
        runDaily(
          'reliability',
          Temporal.PlainTime.from('04:30'),
          async () => {
            log.info(
              { groups: await rebuildReliability(pool, systemClock) },
              'reliability counted',
            );
          },
          { clock: systemClock, log, sleep: sleepUnlessStopped },
          stopPolling.signal,
        ),
      )
      .catch(crash),
    // §5.3: step every due commute every 30 s, whether or not the feed is up (§5.5).
    (async () => {
      while (!stopPolling.signal.aborted) {
        try {
          await monitor.tick();
        } catch (err) {
          log.error({ err }, 'monitor tick failed');
        }
        await sleepUnlessStopped(MONITOR_TICK_MS, stopPolling.signal);
      }
    })().catch(crash),
    // §5.5: check feed health every minute so Fly's logs show each change even when no
    // uptime monitor is asking. check() never throws (a failed lookup is "unknown").
    (async () => {
      const stopped = () => stopPolling.signal.aborted;
      while (!stopped()) {
        await sleepUnlessStopped(FEED_HEALTH_CHECK_MS, stopPolling.signal);
        if (stopped()) return;
        await feedHealth.check();
      }
    })().catch(crash),
    // §5.4: check push receipts and drop unregistered tokens. A failed check retries next time.
    (async () => {
      const stopped = () => stopPolling.signal.aborted;
      while (!stopped()) {
        await sleepUnlessStopped(RECEIPT_CHECK_MS, stopPolling.signal);
        if (stopped()) return;
        try {
          await notifier.checkReceipts();
        } catch (err) {
          log.error({ err }, 'push receipt check failed');
        }
      }
    })().catch(crash),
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
