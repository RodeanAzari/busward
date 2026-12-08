import type { PlanVehicleResponse } from '@bustle/shared';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { formatClock, minutesUntil } from '../today/time';
import { busView } from './bus';

// "Where's my bus" (08; Phase 2, development builds only; DECISIONS 2026-12-08): what to say from
// the server's answer to GET /v1/plans/:id/vehicle. Stops away are shown only while a live
// position (at most 120 s old, counting since the answer arrived) puts the bus on the student's
// own trip; a bus finishing its previous trip says so instead. A departure from the timetable is
// labelled "Scheduled · no live data", never shown as live (§5.5). Every row carries words, so
// the dots never carry meaning alone (§8).

const s = strings.wheresMyBus;

export type StopMark = 'bus' | 'between' | 'mine' | 'off';

export interface StopRow {
  readonly key: string;
  readonly title: string;
  readonly detail: string | null;
  readonly mark: StopMark;
}

export interface WheresMyBusView {
  readonly title: string;
  /** Minutes until the bus leaves the student's stop; null when it will not (passed, cancelled). */
  readonly minutes: number | null;
  readonly tag: string;
  readonly headline: string;
  readonly detail: string | null;
  readonly rows: readonly StopRow[];
}

/** Null when there is no answer yet or no single bus (a return trip, no route). */
export function wheresMyBusView(
  answer: PlanVehicleResponse | undefined,
  receivedAt: number,
  now: number,
  stopName: (id: string) => string | undefined,
): WheresMyBusView | null {
  const trip = answer?.trip ?? null;
  const bus = busView(answer, receivedAt, now);
  if (answer === undefined || trip === null || bus === null) return null;
  const name = (id: string) => stopName(id) ?? fill(s.unknownStop, { id });
  const title = fill(s.title, { route: bus.route });
  const onTrip = bus.kind === 'live' && !bus.previousTrip;
  const previous = bus.kind === 'live' && bus.previousTrip;
  const tag = onTrip ? s.tagLive : previous ? s.tagPrevious : s.tagNone;
  const getOff: StopRow = {
    key: 'off',
    title: name(trip.to_stop_id),
    detail: s.rowGetOff,
    mark: 'off',
  };

  const p = answer.progress;
  if (p === null || p.boarding !== 'upcoming' || p.departure === null) {
    const headline =
      p === null
        ? s.noTimes
        : p.boarding === 'canceled'
          ? s.canceled
          : p.boarding === 'skipped'
            ? s.skipped
            : s.passed;
    const mine: StopRow = {
      key: 'mine',
      title: name(trip.from_stop_id),
      detail: s.rowYourStopPlain,
      mark: 'mine',
    };
    return { title, minutes: null, tag, headline, detail: null, rows: [mine, getOff] };
  }

  const time = formatClock(p.departure.at);
  const stopsAway = onTrip ? p.stops_away : null;
  const headline =
    stopsAway !== null
      ? stopsAway === 1
        ? s.stopsAwayOne
        : fill(s.stopsAwayOther, { count: String(stopsAway) })
      : previous
        ? s.previous
        : fill(s.leavesAt, { time });
  const detail = fill(p.departure.live ? s.departLive : s.departScheduled, { time });

  const rows: StopRow[] = [];
  if (previous) {
    rows.push({ key: 'bus', title: s.rowPrevious, detail: s.rowPreviousDetail, mark: 'bus' });
  } else if (stopsAway !== null && stopsAway >= 2 && p.next_stop_id !== null) {
    rows.push({ key: 'bus', title: name(p.next_stop_id), detail: s.rowBusHeading, mark: 'bus' });
    const between = stopsAway - 2;
    if (between > 0) {
      rows.push({
        key: 'between',
        title:
          between === 1 ? s.rowBetweenOne : fill(s.rowBetweenOther, { count: String(between) }),
        detail: null,
        mark: 'between',
      });
    }
  }
  rows.push({
    key: 'mine',
    title: name(trip.from_stop_id),
    detail: fill(stopsAway === 1 ? s.rowYourStopNext : s.rowYourStop, { time }),
    mark: 'mine',
  });
  rows.push(getOff);

  return {
    title,
    minutes: Math.max(0, minutesUntil(p.departure.at, now)),
    tag,
    headline,
    detail,
    rows,
  };
}

/** The screen's route (src/app/bus/[id].tsx). */
export const wheresMyBusRoute = (planId: string) => `/bus/${encodeURIComponent(planId)}`;
