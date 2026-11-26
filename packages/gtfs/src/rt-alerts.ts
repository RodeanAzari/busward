// Decode and validate an LTC GTFS-realtime Alerts feed (CLAUDE.md §4.1 item 7, §2.4 #7).
// Untrusted input (HTTP only): a bad header rejects the feed, a bad alert is dropped and counted.

import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import { z } from 'zod';
import { RealtimeFeedError } from './rt.ts';

const { FeedMessage } = GtfsRealtimeBindings.transit_realtime;

/** LTC's "no end" marker: 32503698000 = year 3000 (§4.1 item 7). Anything past 2100 counts. */
const OPEN_ENDED_AFTER = 4_102_444_800;

export interface ActivePeriod {
  start: Temporal.Instant | null;
  /** Null when open-ended. */
  end: Temporal.Instant | null;
}

export interface ServiceAlert {
  id: string;
  header: string;
  description: string;
  cause: string;
  effect: string;
  severity: string;
  periods: ActivePeriod[];
  routeIds: string[];
  stopIds: string[];
}

export interface AlertsFeed {
  timestamp: Temporal.Instant;
  alerts: ServiceAlert[];
  rejected: number;
}

const Epoch = z
  .number()
  .int()
  .min(1_577_836_800)
  .transform((s) =>
    s > OPEN_ENDED_AFTER ? null : Temporal.Instant.fromEpochMilliseconds(s * 1000),
  );

const Header = z.object({
  timestamp: z
    .number()
    .int()
    .min(1_577_836_800)
    .max(OPEN_ENDED_AFTER)
    .transform((s) => Temporal.Instant.fromEpochMilliseconds(s * 1000)),
});

/** English text (the only language LTC sends), CRLF normalised, trimmed, length-capped. */
const Text = z
  .object({ translation: z.array(z.object({ text: z.string(), language: z.string().optional() })) })
  .optional()
  .transform((t) => {
    const list = t?.translation ?? [];
    const en = list.find((x) => x.language === 'en') ?? list[0];
    return (en?.text ?? '').replace(/\r\n?/g, '\n').trim().slice(0, 4000);
  });

const Entity = z.object({
  id: z.string().min(1).max(100),
  alert: z
    .object({
      activePeriod: z
        .array(z.object({ start: Epoch.optional(), end: Epoch.optional() }))
        .default([]),
      informedEntity: z
        .array(
          z.object({
            routeId: z.string().min(1).max(100).optional(),
            stopId: z.string().min(1).max(100).optional(),
          }),
        )
        .min(1),
      cause: z.string().default('UNKNOWN_CAUSE'),
      effect: z.string().default('UNKNOWN_EFFECT'),
      severityLevel: z.string().default('UNKNOWN_SEVERITY'),
      headerText: Text,
      descriptionText: Text,
    })
    .optional(),
});

const unique = (xs: (string | undefined)[]) =>
  [...new Set(xs.filter((x): x is string => x !== undefined))].sort();

export function decodeAlerts(bytes: Uint8Array): AlertsFeed {
  let raw: Record<string, unknown>;
  try {
    raw = FeedMessage.toObject(FeedMessage.decode(bytes), {
      longs: Number,
      enums: String,
      defaults: false,
    });
  } catch (err) {
    throw new RealtimeFeedError(`alerts: not a FeedMessage (${String(err)})`);
  }
  const header = Header.safeParse(raw.header);
  if (!header.success) throw new RealtimeFeedError('alerts: missing or invalid header');

  const alerts: ServiceAlert[] = [];
  let rejected = 0;
  for (const e of Array.isArray(raw.entity) ? (raw.entity as unknown[]) : []) {
    const parsed = Entity.safeParse(e);
    if (!parsed.success) {
      rejected++;
      continue;
    }
    const a = parsed.data.alert;
    if (a === undefined) continue;
    alerts.push({
      id: parsed.data.id,
      header: a.headerText,
      description: a.descriptionText,
      cause: a.cause,
      effect: a.effect,
      severity: a.severityLevel,
      periods: a.activePeriod.map((p) => ({ start: p.start ?? null, end: p.end ?? null })),
      routeIds: unique(a.informedEntity.map((i) => i.routeId)),
      stopIds: unique(a.informedEntity.map((i) => i.stopId)),
    });
  }
  return { timestamp: header.data.timestamp, alerts, rejected };
}

/** Active at `at`: no periods means always active (GTFS-RT); else inside any period. */
export function isActive(alert: ServiceAlert, at: Temporal.Instant): boolean {
  if (alert.periods.length === 0) return true;
  return alert.periods.some(
    (p) =>
      (p.start === null || Temporal.Instant.compare(p.start, at) <= 0) &&
      (p.end === null || Temporal.Instant.compare(at, p.end) < 0),
  );
}

/** Alerts active at `at` that name any of `routeIds` (§2.4 #7: only the user's routes). */
export function alertsFor(
  feed: AlertsFeed,
  routeIds: ReadonlySet<string>,
  at: Temporal.Instant,
): ServiceAlert[] {
  return feed.alerts.filter((a) => isActive(a, at) && a.routeIds.some((r) => routeIds.has(r)));
}
