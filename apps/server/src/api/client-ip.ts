// The client address that per-IP rate limits key on (CLAUDE.md §10.3).

import { isIP } from 'node:net';
import type { FastifyRequest } from 'fastify';

/**
 * Behind Fly's proxy every request comes from fly-proxy, so `request.ip` is the same for all
 * clients. Fly sets `Fly-Client-IP` to the real client and overwrites any value the client
 * sent (checked 2026-12-07; X-Forwarded-For, by contrast, keeps client-supplied entries), so
 * the header is used only when `trustFlyClientIp` says the server is behind that proxy.
 * Anything but a single valid IP address falls back to `request.ip`, so a header can never
 * become an arbitrary key.
 */
export function clientIp(request: FastifyRequest, trustFlyClientIp: boolean): string {
  if (!trustFlyClientIp) return request.ip;
  const header = request.headers['fly-client-ip'];
  const value = typeof header === 'string' ? header.trim() : '';
  return isIP(value) === 0 ? request.ip : value;
}
