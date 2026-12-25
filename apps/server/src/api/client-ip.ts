// The client address that per-IP rate limits key on (CLAUDE.md §10.3).

import { isIP } from 'node:net';
import type { FastifyRequest } from 'fastify';

/**
 * The key for one client's address. An IPv6 client usually holds a whole /64 and can use a new
 * address for every request, so IPv6 keys on the /64 (security review F8); an IPv4 address
 * written as IPv6 (::ffff:192.0.2.1) keys as that IPv4 address.
 */
export function limitKey(ip: string): string {
  if (isIP(ip) !== 6) return ip;
  // URL parsing gives one spelling: lower case, no leading zeros, dotted parts as hex.
  const text = new URL(`http://[${ip.replace(/%.*$/, '')}]/`).hostname.slice(1, -1);
  const [head = '', tail = ''] = text.split('::');
  const parts = (s: string) => (s === '' ? [] : s.split(':'));
  const before = parts(head);
  const after = parts(tail);
  const zeros = Array.from({ length: 8 - before.length - after.length }, () => '0');
  const groups = [...before, ...zeros, ...after];
  if (groups.slice(0, 6).join(':') === '0:0:0:0:0:ffff') {
    return groups
      .slice(6)
      .flatMap((g) => [parseInt(g, 16) >> 8, parseInt(g, 16) & 255])
      .join('.');
  }
  return `${groups.slice(0, 4).join(':')}::/64`;
}

/**
 * Behind Fly's proxy every request comes from fly-proxy, so `request.ip` is the same for all
 * clients. Fly sets `Fly-Client-IP` to the real client and overwrites any value the client
 * sent (checked 2026-12-07; X-Forwarded-For, by contrast, keeps client-supplied entries), so
 * the header is used only when `trustFlyClientIp` says the server is behind that proxy.
 * Anything but a single valid IP address falls back to `request.ip`, so a header can never
 * become an arbitrary key.
 */
export function clientIp(request: FastifyRequest, trustFlyClientIp: boolean): string {
  if (!trustFlyClientIp) return limitKey(request.ip);
  const header = request.headers['fly-client-ip'];
  const value = typeof header === 'string' ? header.trim() : '';
  return limitKey(isIP(value) === 0 ? request.ip : value);
}
