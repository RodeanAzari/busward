import type { PlanVehicleResponse } from '@busward/shared';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { formatClock, minutesUntil } from '../today/time';
import { busView } from './bus';

// "Where's my bus" (08; Phase 2, development builds only; DECISIONS 2026-12-08): what to say from
// the server's answer to GET /v1/plans/:id/vehicle. Stops away are shown only while a live
// position (at most 120 s old, counting since the answer arrived) puts the bus on the student's
// own trip; a bus finishing its previous trip says so instead. A departure from the timetable is
// labelled "Scheduled · no live data", never shown as live (§5.5), and so is every scheduled
// time in the stop list. The stop list is the server's (`progress.stops`): the stop the bus last
// passed, each stop from the one it reaches next to the student's, then where they get off;
// without a live bus on the trip, only the student's two stops. Every row carries words, so the
// dots never carry meaning alone (§8).

const s = strings.wheresMyBus;

export type StopMark = 'passed' | 'bus' | 'between' | 'skipped' | 'mine' | 'off';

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
  }
  if (p.stops === null) {
    // A server from before the stop list.
    rows.push(
      {
        key: 'mine',
        title: name(trip.from_stop_id),
        detail: fill(s.rowYourStop, {
          time: fill(p.departure.live ? s.timeLive : s.timeScheduled, { time }),
        }),
        mark: 'mine',
      },
      getOff,
    );
  } else {
    // Without a live bus on the trip, the bus's place in the list is not known: the two stops only.
    const stops = onTrip ? p.stops : p.stops.filter((st) => st.role !== null);
    for (const st of stops) rows.push(stopRow(st, onTrip, name));
  }

  return {
    title,
    minutes: Math.max(0, minutesUntil(p.departure.at, now)),
    tag,
    headline,
    detail,
    rows,
  };
}

type ProgressStop = NonNullable<NonNullable<PlanVehicleResponse['progress']>['stops']>[number];

/** One stop of the list, in words: passed, skipped, the bus heading there, or its time. */
function stopRow(st: ProgressStop, onTrip: boolean, name: (id: string) => string): StopRow {
  const key = String(st.stop_sequence);
  const title = name(st.stop_id);
  const time =
    st.at === null
      ? null
      : fill(st.live ? s.timeLive : s.timeScheduled, { time: formatClock(st.at) });
  const next = onTrip && st.state === 'next';
  if (st.state === 'passed') return { key, title, detail: s.rowPassed, mark: 'passed' };
  if (st.state === 'skipped') {
    const detail = st.role === 'alighting' ? s.rowGetOffSkipped : s.rowSkipped;
    return { key, title, detail, mark: 'skipped' };
  }
  if (st.role === 'boarding') {
    const detail =
      time === null ? s.rowYourStopPlain : fill(next ? s.rowYourStopNext : s.rowYourStop, { time });
    return { key, title, detail, mark: 'mine' };
  }
  if (st.role === 'alighting') {
    const detail = time === null ? s.rowGetOff : fill(s.rowGetOffAt, { time });
    return { key, title, detail, mark: 'off' };
  }
  if (next) {
    const detail = time === null ? s.rowBusHeadingPlain : fill(s.rowBusHeading, { time });
    return { key, title, detail, mark: 'bus' };
  }
  return { key, title, detail: time, mark: 'between' };
}

/** The screen's route (src/app/bus/[id].tsx). */
export const wheresMyBusRoute = (planId: string) => `/bus/${encodeURIComponent(planId)}`;
