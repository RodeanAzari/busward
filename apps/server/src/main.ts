import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createPool, pingDatabase } from './db/client.ts';
import { currentFeedVersion } from './feeds/static-loader.ts';
import { systemClock } from '@bustle/shared';

const config = loadConfig(process.env);
const pool = createPool(config.DATABASE_URL);

const app = buildApp({
  checkDatabase: () => pingDatabase(pool),
  staticFeedVersion: async () => (await currentFeedVersion(pool, systemClock))?.feedVersion ?? null,
  logger: {
    level: config.LOG_LEVEL,
    redact: ['req.headers.authorization'],
  },
});

pool.on('error', (err) => {
  app.log.error({ err }, 'idle database client error');
});

async function shutdown(signal: string): Promise<void> {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  await pool.end();
}
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ port: config.PORT, host: config.HOST });
