// Push text for the last-bus warning (CLAUDE.md §2.4 F7, DECISIONS 2026-12-08). Lock-screen
// safe (§5.4): route, stop and times only, never the course. A time without live data is
// labelled scheduled (§5.5). A bus that will not come is said so; it is never pointed to.
// All wording lives in STRINGS so it can be translated later (§8).

import type { BrokenReason, Forecast } from '@busward/gtfs/monitor';
import type { LastBusMessage } from '@busward/gtfs/last-bus';
import { clockTime, type AlertText, type Names } from './alert-text.ts';

export const STRINGS = {
  title: 'Last bus home',
  stillOnCampus: 'Still on campus?',
  bus: (route: string, time: string, stop: string) => `Route ${route} at ${time} from ${stop}`,
  onTime: 'on time',
  late: (min: number) => `${String(min)} min late`,
  early: (min: number) => `${String(min)} min early`,
  scheduled: 'scheduled',
  leaveBy: (time: string) => `leave by ${time}`,
  broken: {
    canceled: 'is cancelled',
    skipped: 'won’t stop where you need it',
    transfer: 'won’t connect with your transfer',
    passed: 'has already left',
  } satisfies Record<BrokenReason, string>,
  openApp: 'Open the app for options.',
} as const;

/** "on time" / "3 min late" for a live bus; "scheduled" otherwise (§5.5). */
function status(f: Forecast): string {
  if (!f.live) return STRINGS.scheduled;
  const min = Math.round(f.delaySecs / 60);
  if (min === 0) return STRINGS.onTime;
  return min > 0 ? STRINGS.late(min) : STRINGS.early(-min);
}

/**
 * "Still on campus? Route 2 at 10:12 from Natural Science (scheduled) — leave by 10:05", or,
 * for a bus that will not come, "Route 2 at 10:12 from Natural Science is cancelled. Open the
 * app for options."
 */
export function lastBusText(m: LastBusMessage, names: Names): AlertText {
  const f = m.trip;
  const leg = f.option.legs[0];
  const bus = STRINGS.bus(
    names.route(leg?.routeId ?? ''),
    clockTime(f.departAt),
    names.stop(f.option.from.stopId),
  );
  if (!m.ok) {
    const why = STRINGS.broken[f.broken?.reason ?? 'passed'];
    return { title: STRINGS.title, body: `${bus} ${why}. ${STRINGS.openApp}` };
  }
  return {
    title: STRINGS.title,
    body: `${STRINGS.stillOnCampus} ${bus} (${status(f)}) — ${STRINGS.leaveBy(clockTime(f.leaveAt))}`,
  };
}
