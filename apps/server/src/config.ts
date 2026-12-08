import { z } from 'zod';
import { DEFAULT_QUIET_HOURS, parseQuietWindow } from './feeds/feed-health.ts';

const Env = z
  .object({
    DATABASE_URL: z.url(),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    HOST: z.string().default('0.0.0.0'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    /** Only one process in the whole system may poll LTC (§4.1); off unless set to "true". */
    POLLER_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    /** Contact email sent in the poller's User-Agent (§4.1). Required when polling. */
    POLLER_CONTACT: z.email().optional(),
    /** Expo push access token (§10.4: only our server can send to our tokens). Optional locally. */
    EXPO_ACCESS_TOKEN: z.string().min(1).optional(),
    /** Folder with london.pmtiles and fonts/ from `pnpm map:tiles` (Map tab). Optional. */
    MAP_DATA_DIR: z.string().min(1).optional(),
    /**
     * Take the client address from Fly's `Fly-Client-IP` header (set by fly-proxy, which
     * overwrites any value the client sends). Only true behind Fly's proxy: anywhere else a
     * client could pick its own rate-limit key. Off unless set to "true".
     */
    TRUST_FLY_CLIENT_IP: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    /**
     * Toronto hours ("HH:MM-HH:MM", or "off") in which a silent real-time feed does not make
     * GET /v1/health/feeds unhealthy: LTC runs no buses then (DECISIONS 2026-12-08).
     */
    FEED_QUIET_HOURS: z
      .string()
      .default(DEFAULT_QUIET_HOURS)
      .transform((v, ctx) => {
        try {
          return parseQuietWindow(v);
        } catch {
          ctx.addIssue({ code: 'custom', message: 'must be "HH:MM-HH:MM" or "off"' });
          return z.NEVER;
        }
      }),
  })
  .refine((c) => !c.POLLER_ENABLED || c.POLLER_CONTACT !== undefined, {
    path: ['POLLER_CONTACT'],
    message: 'required when POLLER_ENABLED is true',
  });
export type Config = z.infer<typeof Env>;

/** Parse configuration from the environment. Throws with the failing keys (never their values). */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const result = Env.safeParse(env);
  if (!result.success) {
    const keys = result.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid environment configuration: ${keys}`);
  }
  return result.data;
}
