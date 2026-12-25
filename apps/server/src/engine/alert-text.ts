// Push text for the monitor's messages (CLAUDE.md §5.3–§5.5). Every body must be useful on the
// lock screen and never names the course (§5.4): only routes, stops, times and the building
// code. All wording lives in STRINGS so it can be translated later (§8).

import type { Forecast, Message, Phase, UpdateReason } from '@busward/gtfs/monitor';
import type { Precip, WeatherBuffer } from '@busward/gtfs/weather';

export interface Names {
  /** Route short name as riders know it, e.g. "2" for route_id "02". */
  route(routeId: string): string;
  stop(stopId: string): string;
}

const STRINGS_PRECIP: Record<Precip, string> = {
  rain: 'rain',
  snow: 'snow',
  freezing: 'freezing rain',
};

export const STRINGS = {
  route: (r: string) => `Route ${r}`,
  leaveIn: (min: number) => `Leave in ${String(min)} min`,
  leaveNow: 'Leave now',
  inMin: (min: number) => (min <= 0 ? 'due now' : `in ${String(min)} min`),
  onTime: 'on time',
  late: (min: number) => `${String(min)} min late`,
  early: (min: number) => `${String(min)} min early`,
  scheduled: 'scheduled time, no live data',
  arrive: (building: string, time: string) => `arrive ${building} ${time}`,
  backup: (time: string, live: boolean, lateness: string) =>
    `backup ${time}${live ? '' : ' scheduled'} (${lateness})`,
  leaveAt: (time: string) => `Leave at ${time}`,
  /** An update after "leave now": the bus's new time, no leave time (Q35). */
  nowAt: (bus: string) => `${bus} now at`,
  from: (stop: string) => `From ${stop}`,
  instead: (what: string) => `Take ${what} instead`,
  reason: {
    canceled: (bus: string) => `${bus} is cancelled`,
    skipped: (bus: string) => `${bus} won't stop where you need it`,
    transfer: () => `Your transfer won't connect`,
    passed: (bus: string) => `${bus} has already left`,
    late: (bus: string) => `${bus} is running late`,
    too_late: (bus: string) => `Too late for ${bus}`,
    missed: () => `Next bus`,
    moved: (bus: string) => `Change: ${bus}`,
  } satisfies Record<UpdateReason, (bus: string) => string>,
  /** Why the leave time is earlier (P2-5): the walking minutes the forecast added. */
  weather: (min: number, precip: Precip) =>
    `+${String(min)} min walking for ${STRINGS_PRECIP[precip]}`,
  noRoute: 'No bus gets you there on time',
  noRouteBody: (bus: string, why: string) => `${bus}: ${why}. Open the app for options.`,
  why: {
    canceled: 'cancelled',
    skipped: 'stop skipped',
    transfer: 'transfer won’t connect',
    passed: 'already left',
    late: 'running late',
    too_late: 'too late to catch',
    missed: 'missed',
    moved: 'changed',
  } satisfies Record<UpdateReason, string>,
} as const;

export interface AlertContext {
  names: Names;
  /** Building code of the class (never the course name). */
  building: string;
  classStartAt: Temporal.Instant;
  now: Temporal.Instant;
  /**
   * The commute's weather buffer (gtfs/weather.ts). Named on the heads-up, the alert that first
   * gives the leave time (the buffer is fixed from then on); later alerts keep it unsaid.
   */
  weather?: WeatherBuffer | null;
}

export interface AlertText {
  title: string;
  body: string;
}

/**
 * Does this push carry the "I missed it" button (§5.3)? A leave-now does, and so does an update
 * that leaves the commute at the leave-now stage (`after`, the phase once it is sent): one that
 * replaces a sent leave-now for the bus the student is heading to, or a switch to a bus they must
 * leave for at once. Both take the leave-now's place on the lock screen (same collapse key), so
 * without the button it would vanish exactly when the bus changed. Not on a heads-up, an update
 * before leave-now, or a re-plan to a bus still to come (REPLANNED): the student has not been
 * told to leave for that bus, and its own leave-now will carry the button. Never on no-route (it
 * names no bus to have missed) or the trip-home digest (POST /plans/:id/missed takes outbound
 * plans only).
 */
export function offersMissed(m: Pick<Message, 'kind'>, after: Phase): boolean {
  return m.kind === 'leave_now' || (m.kind === 'update' && after === 'LEAVE_SENT');
}

/** "8:49": local 12-hour time; alerts are always within the hour, so no a.m./p.m. */
export function clockTime(at: Temporal.Instant): string {
  const t = at.toZonedDateTimeISO('America/Toronto');
  const h = t.hour % 12 === 0 ? 12 : t.hour % 12;
  return `${String(h)}:${String(t.minute).padStart(2, '0')}`;
}

const minutesUntil = (from: Temporal.Instant, to: Temporal.Instant) =>
  Math.round(to.since(from).total('minutes'));

/** "on time" / "3 min late" for a live bus; the scheduled label otherwise (§5.5). */
function status(f: Forecast): string {
  if (!f.live) return STRINGS.scheduled;
  const min = Math.round(f.delaySecs / 60);
  if (min === 0) return STRINGS.onTime;
  return min > 0 ? STRINGS.late(min) : STRINGS.early(-min);
}

function route(f: Forecast, names: Names): string {
  const leg = f.option.legs[0];
  return leg === undefined ? '' : STRINGS.route(names.route(leg.routeId));
}

/** "Route 2 at 8:49"; `departAt` overrides the forecast's time (the time last told, Q36). */
function bus(f: Forecast, names: Names, departAt = f.departAt): string {
  const r = route(f, names);
  return r === '' ? '' : `${r} at ${clockTime(departAt)}`;
}

/** Whole minutes after the class start the student reaches the door, rounded up; 0 if in time. */
function minutesLate(f: Forecast, classStartAt: Temporal.Instant): number {
  return Math.max(0, Math.ceil(f.doorArrivalAt.since(classStartAt).total('minutes')));
}

/** How the arrival compares with the class start: "on time" or "6 min late". */
function lateness(f: Forecast, classStartAt: Temporal.Instant): string {
  const min = minutesLate(f, classStartAt);
  return min > 0 ? STRINGS.late(min) : STRINGS.onTime;
}

export function alertText(m: Message, ctx: AlertContext): AlertText {
  const { names } = ctx;
  const arrival = (f: Forecast) => STRINGS.arrive(ctx.building, clockTime(f.doorArrivalAt));
  // Any arrival after the class start says by how much (founder answer to Q33, 2026-12-03).
  const late = (f: Forecast) => minutesLate(f, ctx.classStartAt) > 0;
  const arrive = (f: Forecast) =>
    late(f) ? `${arrival(f)} (${lateness(f, ctx.classStartAt)})` : arrival(f);

  if (m.kind === 'no_route' || m.trip === null) {
    const why = STRINGS.why[m.reason ?? 'missed'];
    return {
      title: STRINGS.noRoute,
      body: m.previous
        ? STRINGS.noRouteBody(bus(m.previous, names, m.previousAt ?? undefined), why)
        : STRINGS.noRoute,
    };
  }
  const f = m.trip;
  const from = names.stop(f.option.from.stopId);
  const w = ctx.weather ?? null;
  const weather = w === null ? [] : [STRINGS.weather(w.homeMin + w.campusMin, w.precip)];
  // A backup without live data says so (§5.5; founder answer to Q39, 2026-12-03).
  const backup = m.backup
    ? STRINGS.backup(
        clockTime(m.backup.departAt),
        m.backup.live,
        lateness(m.backup, ctx.classStartAt),
      )
    : null;

  switch (m.kind) {
    case 'heads_up':
      return {
        title: STRINGS.leaveIn(Math.max(0, minutesUntil(ctx.now, f.leaveAt))),
        body: [`${bus(f, names)} from ${from}`, status(f), arrive(f), ...weather].join(' · '),
      };
    case 'leave_now':
      return {
        title: STRINGS.leaveNow,
        body: [
          `${route(f, names)} ${STRINGS.inMin(minutesUntil(ctx.now, f.departAt))} from ${from}`,
          ...(f.live ? [] : [STRINGS.scheduled]),
          // No arrival when in time (the heads-up gave it); a late one is worth the space.
          ...(late(f) ? [arrive(f)] : []),
          ...(backup ? [backup] : []),
        ].join(' · '),
      };
    case 'update': {
      const reason = m.reason ?? 'moved';
      const head = STRINGS.reason[reason](
        m.previous ? bus(m.previous, names, m.previousAt ?? undefined) : bus(f, names),
      );
      const action = m.urgent ? STRINGS.leaveNow : STRINGS.leaveAt(clockTime(f.leaveAt));
      if (reason === 'moved' && m.leaveSent) {
        // The student has been told to leave and is probably at the stop: the new time only.
        return {
          title: `${STRINGS.nowAt(route(f, names))} ${clockTime(f.departAt)} · ${status(f)}`,
          body: [STRINGS.from(from), arrive(f), ...(backup ? [backup] : [])].join(' · '),
        };
      }
      if (reason === 'moved') {
        return {
          title: `${action} · ${status(f)}`,
          body: [`${bus(f, names)} from ${from}`, arrive(f), ...(backup ? [backup] : [])].join(
            ' · ',
          ),
        };
      }
      return {
        title: `${head} · ${action}`,
        body: [
          STRINGS.instead(`${bus(f, names)} from ${from}`),
          status(f),
          `${arrival(f)} (${lateness(f, ctx.classStartAt)})`,
        ].join(' · '),
      };
    }
  }
}
