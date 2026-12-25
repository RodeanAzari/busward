// Push text for the trip-home digest (CLAUDE.md §2.4 Phase 1 #6). Lock-screen safe (§5.4):
// only routes, stops and times, never the course. A time without live data is labelled
// scheduled (§5.5). All wording lives in STRINGS so it can be translated later (§8).

import type { BrokenReason, Forecast } from '@busward/gtfs/monitor';
import type { ReturnMessage } from '@busward/gtfs/return-alert';
import { clockTime, type AlertText, type Names } from './alert-text.ts';

export const STRINGS = {
  title: 'Buses home after class',
  noBusTitle: (time: string) => `No bus home after ${time}`,
  route: (r: string) => `Route ${r}`,
  at: (route: string, time: string) => `${route} at ${time}`,
  from: (stop: string) => `from ${stop}`,
  onTime: 'on time',
  late: (min: number) => `${String(min)} min late`,
  early: (min: number) => `${String(min)} min early`,
  scheduled: 'scheduled',
  noOption: 'No earlier bus you can still catch',
  lastBus: (time: string) => `last bus ${time}`,
  leaveBy: (time: string) => `leave by ${time}`,
  lastBusBroken: {
    canceled: (time: string) => `last bus ${time} is cancelled`,
    skipped: (time: string) => `last bus ${time} won't stop where you need it`,
    passed: () => `last bus already left`,
    transfer: (time: string) => `last bus ${time}: transfer won’t connect`,
  } satisfies Record<BrokenReason, (time: string) => string>,
  openApp: 'Open the app for options.',
} as const;

/** "on time" / "3 min late" for a live bus; "scheduled" otherwise (§5.5). */
function status(f: Forecast): string {
  if (!f.live) return STRINGS.scheduled;
  const min = Math.round(f.delaySecs / 60);
  if (min === 0) return STRINGS.onTime;
  return min > 0 ? STRINGS.late(min) : STRINGS.early(-min);
}

const routeOf = (f: Forecast) => f.option.legs[0]?.routeId ?? '';

/**
 * "Route 2 at 4:52 from Natural Science (on time)" for the first bus; later ones only say
 * what differs: "5:07", "Route 6 at 5:10 from Elgin Hall", "(4 min late)", "(scheduled)".
 */
function line(f: Forecast, first: Forecast | null, names: Names): string {
  const time = clockTime(f.departAt);
  const head =
    first === null || routeOf(f) !== routeOf(first)
      ? STRINGS.at(STRINGS.route(names.route(routeOf(f))), time)
      : time;
  const stop =
    first === null || f.option.from.stopId !== first.option.from.stopId
      ? ` ${STRINGS.from(names.stop(f.option.from.stopId))}`
      : '';
  const s = status(f);
  const note = first === null || s !== STRINGS.onTime ? ` (${s})` : '';
  return `${head}${stop}${note}`;
}

function lastBusPart(last: ReturnMessage['lastBus']): string {
  const f = last.trip;
  const time = clockTime(f.departAt);
  if (!last.ok) return STRINGS.lastBusBroken[f.broken?.reason ?? 'passed'](time);
  const head = f.live ? STRINGS.lastBus(time) : `${STRINGS.lastBus(time)} (${STRINGS.scheduled})`;
  return last.soon ? `${head} — ${STRINGS.leaveBy(clockTime(f.leaveAt))}` : head;
}

export function returnText(m: ReturnMessage, names: Names): AlertText {
  const [first, ...rest] = m.options;
  if (first === undefined && !m.lastBus.ok) {
    const why = lastBusPart(m.lastBus);
    return {
      title: STRINGS.noBusTitle(clockTime(m.readyAt)),
      body: `${why.charAt(0).toUpperCase()}${why.slice(1)}. ${STRINGS.openApp}`,
    };
  }
  const buses =
    first === undefined
      ? [STRINGS.noOption]
      : [line(first, null, names), ...rest.map((f) => line(f, first, names))];
  return { title: STRINGS.title, body: [...buses, lastBusPart(m.lastBus)].join(' · ') };
}
