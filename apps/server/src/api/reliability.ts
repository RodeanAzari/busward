// Past lateness on GET /v1/departures and GET /v1/today (P2-1; DECISIONS 2026-12-24
// "Reliability figures"). The figures are counted nightly by jobs/reliability.ts.

import type pg from 'pg';
import {
  localTimeToInstant,
  serviceDayOrigin,
  type Reliability,
  type TodayOption,
  type TodayResponse,
} from '@busward/shared';
import { ordinaryWeekday } from '../jobs/reliability.ts';

/** A timetabled bus at one stop. */
export interface BusAtStop {
  feedVersionId: number;
  tripId: string;
  /** GTFS service date (YYYY-MM-DD). */
  serviceDate: string;
  stopId: string;
  /** The timetabled time there (ISO instant), never a prediction. */
  scheduledAt: string;
}

interface Figures {
  shown: Reliability;
  p80LateSecs: number;
}

interface Log {
  error(obj: object, msg: string): void;
}

const serviceSecs = (b: BusAtStop) =>
  Math.round(
    Temporal.Instant.from(b.scheduledAt)
      .since(serviceDayOrigin(Temporal.PlainDate.from(b.serviceDate)))
      .total('seconds'),
  );

/**
 * The past lateness of each bus, in the order given; null on a weekend or holiday and where too
 * few trips were seen. The figures are extra, so a failed lookup is logged and answers null for
 * all rather than failing the times the student needs.
 */
async function figuresFor(
  pool: pg.Pool,
  buses: readonly BusAtStop[],
  log: Log,
): Promise<(Figures | null)[]> {
  const out: (Figures | null)[] = buses.map(() => null);
  if (buses.length === 0) return out;
  try {
    const res = await pool.query<{
      i: number;
      late_share: number;
      weekdays: number;
      p80_late_secs: number;
    }>(
      `select w.i::int as i, r.late_share, r.weekdays, r.p80_late_secs
         from unnest($1::int[], $2::text[], $3::date[], $4::text[], $5::int[])
              with ordinality as w(version, trip_id, date, stop_id, secs, i)
         join trips t on t.feed_version_id = w.version and t.trip_id = w.trip_id
         join stop_reliability r on r.route_id = t.route_id and r.direction_id = t.direction_id
                                and r.stop_id = w.stop_id and r.hour = w.secs / 3600
        where ${ordinaryWeekday('w.date', 'w.version')}`,
      [
        buses.map((b) => b.feedVersionId),
        buses.map((b) => b.tripId),
        buses.map((b) => b.serviceDate),
        buses.map((b) => b.stopId),
        buses.map(serviceSecs),
      ],
    );
    for (const r of res.rows) {
      out[r.i - 1] = {
        shown: { late_share: r.late_share, weekdays: r.weekdays },
        p80LateSecs: r.p80_late_secs,
      };
    }
  } catch (err) {
    log.error({ err }, 'reliability lookup failed');
  }
  return out;
}

export async function reliabilityFor(
  pool: pg.Pool,
  buses: readonly BusAtStop[],
  log: Log,
): Promise<(Reliability | null)[]> {
  return (await figuresFor(pool, buses, log)).map((f) => f?.shown ?? null);
}

type Commute = TodayResponse['commutes'][number];

/** What the lookup needs from the commute's row besides the answer itself. */
export interface CommuteSource {
  commute: Commute;
  feedVersionId: number;
  /** The class's start: Toronto seconds of the day. */
  classStartSecs: number;
}

const optionsOf = (c: Commute): TodayOption[] =>
  [
    c.primary,
    c.backup?.option,
    c.safe,
    ...c.next,
    c.last_bus,
    c.monitor?.primary,
    c.monitor?.backup?.option,
  ].filter((o) => o != null);

/**
 * The last bus of the planned trip, where it gets to campus, if an earlier bus could be advised
 * instead: there is a `safe` option, and the monitor has not moved the student to another bus.
 */
function advisedOn({ commute: c, feedVersionId }: CommuteSource): BusAtStop | null {
  const last = c.primary?.legs.at(-1);
  if (c.kind !== 'outbound' || c.safe === null || last === undefined) return null;
  const watched = c.monitor?.primary.legs[0]?.trip_id;
  if (watched !== undefined && watched !== c.primary?.legs[0]?.trip_id) return null;
  return {
    feedVersionId,
    tripId: last.trip_id,
    serviceDate: last.service_date,
    stopId: last.to_stop_id,
    scheduledAt: last.arrive_at,
  };
}

/**
 * Fill in each leg's `reliability` (at its boarding stop) and each commute's `often_late` on an
 * answer being built. `often_late`: at least a fifth of past buses reached the campus stop in
 * that hour late enough to miss the class's start. Changes no bus and no alert.
 */
export async function addReliability(
  pool: pg.Pool,
  date: string,
  sources: readonly CommuteSource[],
  log: Log,
): Promise<void> {
  const legs = sources.flatMap((s) =>
    optionsOf(s.commute).flatMap((o) => o.legs.map((leg) => ({ leg, version: s.feedVersionId }))),
  );
  const advised = sources.flatMap((source) => {
    const bus = advisedOn(source);
    return bus === null ? [] : [{ source, bus }];
  });
  const figures = await figuresFor(
    pool,
    [
      ...legs.map(({ leg, version }) => ({
        feedVersionId: version,
        tripId: leg.trip_id,
        serviceDate: leg.service_date,
        stopId: leg.from_stop_id,
        scheduledAt: leg.depart_at,
      })),
      ...advised.map((a) => a.bus),
    ],
    log,
  );
  legs.forEach(({ leg }, i) => {
    leg.reliability = figures[i]?.shown ?? null;
  });
  advised.forEach(({ source: { commute, classStartSecs } }, i) => {
    const f = figures[legs.length + i];
    if (f == null || commute.primary === null) return;
    const arrival = Temporal.Instant.from(commute.primary.door_arrival_at).add({
      seconds: f.p80LateSecs,
    });
    const classStart = localTimeToInstant(Temporal.PlainDate.from(date), classStartSecs);
    commute.often_late = Temporal.Instant.compare(arrival, classStart) > 0;
  });
}
