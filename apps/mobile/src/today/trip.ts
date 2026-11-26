import type { TodayOption } from '@bustle/shared';
import { statusPillContent } from '../components/pill';
import type { TimelineItem } from '../components/timeline';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { departureStatus, shiftOf, type LiveInfo } from './live';
import { formatClock, shiftInstant } from './time';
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
  const status = departureStatus(live);
  if (status !== null) return statusPillContent(status).text;
  return live.kind === 'cancelled' ? s.live.cancelled : s.live.skipped;
}

/** When to leave, moved by the live delay of the first bus (the server's rule, §5.3). */
export function leaveAtShown(option: TodayOption, live: LiveInfo): string {
  return shiftInstant(option.leave_at, shiftOf(live));
}

/** When the first bus leaves, live when known. */
export function departShown(option: TodayOption, live: LiveInfo): string {
  const first = option.legs[0];
  return shiftInstant(first?.depart_at ?? option.leave_at, shiftOf(live));
}

/** Minutes after class start (negative: early), or null when the class time is unknown. */
export function arrivalVsClass(view: CommuteView, option: TodayOption): number | null {
  if (view.kind !== 'outbound' || view.item === null) return null;
  const start = classStartAt(view.targetAt, view.item.start_secs);
  return start === null ? null : minutesVsClass(option.door_arrival_at, start);
}

/**
 * Steps of a trip: leave, board and get off for each bus, arrive. Only the first boarding can
 * have a live time; later times are the timetable's, and when the first bus is live the later
 * rows say so, so a live delay is never silently applied to (or missing from) them.
 */
export function tripTimeline(
  view: CommuteView,
  option: TodayOption,
  live: LiveInfo,
  stopName: StopName,
): TimelineItem[] {
  const name = (id: string) => stopName(id) ?? s.trip.unknownStop;
  const timetabled = live.kind === 'live' ? s.trip.byTimetable : undefined;
  const items: TimelineItem[] = [];
  const first = option.legs[0];
  items.push({
    time: formatClock(leaveAtShown(option, live)),
    title: view.kind === 'outbound' ? s.trip.leaveHome : s.trip.leaveClass,
    ...(first !== undefined && { detail: fill(s.trip.walkTo, { stop: name(first.from_stop_id) }) }),
    kind: 'walk',
  });
  option.legs.forEach((leg, i) => {
    const board = i === 0 ? departShown(option, live) : leg.depart_at;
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
  const vsClass = arrivalVsClass(view, option);
  const arriveDetail = joinDetail(
    vsClass === null ? undefined : classTimingText(vsClass),
    timetabled,
  );
  items.push({
    time: formatClock(option.door_arrival_at),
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
  if (view.status !== 'upcoming' || view.option === null) {
    return {
      title: s.missed.noBus,
      detail:
        view.walkInsteadMinutes === null
          ? s.missed.noBusDetail
          : fill(s.missed.walk, { minutes: view.walkInsteadMinutes }),
    };
  }
  const first = view.option.legs[0];
  const vsClass = arrivalVsClass(view, view.option);
  return {
    title: fill(s.missed.take, { time: formatClock(first?.depart_at ?? view.option.leave_at) }),
    detail: vsClass === null ? null : classTimingText(vsClass),
  };
}
