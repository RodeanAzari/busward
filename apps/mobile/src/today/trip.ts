import { statusPillContent } from '../components/pill';
import type { TimelineItem } from '../components/timeline';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { departureStatus, type LiveInfo, type ShownBus } from './live';
import { formatClock } from './time';
import {
  classStartAt,
  classTimingText,
  minutesVsClass,
  routeName,
  type CommuteView,
} from './view-model';

// Trip detail (07) and the re-plan after "I missed it" (09). Pure, for tests.

const s = strings.today;

export type StopName = (stopId: string) => string | undefined;

/** The live words for the bus, or cancelled / skipped. Always words, never colour alone. */
export function liveWords(live: LiveInfo): string {
  switch (live.kind) {
    case 'live':
    case 'scheduled': {
      const status = departureStatus(live);
      return status === null ? '' : statusPillContent(status).text;
    }
    default:
      return s.live[live.kind];
  }
}

/** Minutes after class start (negative: early), or null when the class time is unknown. */
export function arrivalVsClass(view: CommuteView, bus: ShownBus): number | null {
  if (view.kind !== 'outbound' || view.item === null) return null;
  const start = classStartAt(view.targetAt, view.item.start_secs);
  return start === null ? null : minutesVsClass(bus.doorArrivalAt, start);
}

/**
 * Steps of a trip: leave, board and get off for each bus, arrive. Leave, the first boarding and
 * the arrival are the monitor's forecast (live when the first bus is); the stops in between are
 * the timetable's, and when the first bus is live those rows say so, so a live delay is never
 * silently applied to (or missing from) them.
 */
export function tripTimeline(view: CommuteView, bus: ShownBus, stopName: StopName): TimelineItem[] {
  const { option, live } = bus;
  const name = (id: string) => stopName(id) ?? s.trip.unknownStop;
  const timetabled = live.kind === 'live' ? s.trip.byTimetable : undefined;
  const items: TimelineItem[] = [];
  const first = option.legs[0];
  items.push({
    time: formatClock(bus.leaveAt),
    title: view.kind === 'outbound' ? s.trip.leaveHome : s.trip.leaveClass,
    ...(first !== undefined && { detail: fill(s.trip.walkTo, { stop: name(first.from_stop_id) }) }),
    kind: 'walk',
  });
  option.legs.forEach((leg, i) => {
    const board = i === 0 ? bus.departsAt : leg.depart_at;
    items.push({
      time: formatClock(board),
      title: fill(s.trip.board, { route: routeName(leg.route_id) }),
      detail: joinDetail(name(leg.from_stop_id), i === 0 ? liveWords(live) : timetabled) ?? '',
      kind: 'bus',
    });
    items.push({
      time: formatClock(leg.arrive_at),
      title: fill(s.trip.getOff, { stop: name(leg.to_stop_id) }),
      ...(timetabled !== undefined && { detail: timetabled }),
      kind: 'bus',
    });
  });
  const vsClass = arrivalVsClass(view, bus);
  const arriveDetail = vsClass === null ? undefined : classTimingText(vsClass);
  items.push({
    time: formatClock(bus.doorArrivalAt),
    title:
      view.kind === 'outbound'
        ? view.item === null
          ? s.trip.arrive
          : fill(s.trip.arriveAt, { building: view.item.building_code })
        : s.trip.arriveHome,
    ...(arriveDetail !== undefined && { detail: arriveDetail }),
    kind: 'walk',
  });
  return items;
}

function joinDetail(...parts: (string | undefined)[]): string | undefined {
  const kept = parts.filter((p): p is string => p !== undefined && p !== '');
  return kept.length === 0 ? undefined : kept.join(' · ');
}

/** The heading after "I missed it" (09): the bus now planned, or that none is left. */
export function missedHeadline(view: CommuteView): { title: string; detail: string | null } {
  if (view.status !== 'upcoming' || view.bus === null) {
    return {
      title: s.missed.noBus,
      detail:
        view.walkInsteadMinutes === null
          ? s.missed.noBusDetail
          : fill(s.missed.walk, { minutes: view.walkInsteadMinutes }),
    };
  }
  const vsClass = arrivalVsClass(view, view.bus);
  return {
    title: fill(s.missed.take, { time: formatClock(view.bus.departsAt) }),
    detail: vsClass === null ? null : classTimingText(vsClass),
  };
}
