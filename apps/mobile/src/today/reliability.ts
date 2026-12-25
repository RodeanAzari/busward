import type { Reliability } from '@busward/shared';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { formatClock } from './time';
import { routeName, type CommuteView } from './view-model';

// How past buses have run, in rough words (P2-1; DECISIONS 2026-12-24 "Reliability figures").
// Never a percentage: high figures overstate what the next bus will do.

export type HowOften = keyof typeof strings.reliability.row;

/** The words for a share of buses over 5 min late; the cut-offs are the tested ones. */
export function howOften(lateShare: number): HowOften {
  if (lateShare < 0.05) return 'rarely';
  if (lateShare < 0.15) return 'oneInTen';
  if (lateShare < 0.26) return 'oneInFive';
  if (lateShare < 0.42) return 'oneInThree';
  if (lateShare < 0.6) return 'half';
  return 'most';
}

/** The short note on a Stops row; null without a figure. */
export function reliabilityNote(r: Reliability | null | undefined): string | null {
  return r == null ? null : strings.reliability.row[howOften(r.late_share)];
}

/** "This bus, lately" on the trip screen: the first bus, at the stop where it is boarded. */
export function reliabilityCard(view: CommuteView): { text: string; basis: string } | null {
  const leg = view.bus?.option.legs[0];
  const r = leg?.reliability;
  if (leg === undefined || r == null) return null;
  return {
    text: fill(strings.reliability.card[howOften(r.late_share)], {
      route: routeName(leg.route_id),
    }),
    basis: fill(strings.reliability.basis, { days: r.weekdays }),
  };
}

/** The earlier bus to take instead, in timetable times; null when there is none to offer. */
export function earlierBusText(view: CommuteView): string | null {
  if (view.earlierBus === null) return null;
  return fill(strings.reliability.earlierBus, {
    time: formatClock(view.earlierBus.departsAt),
    leave: formatClock(view.earlierBus.leaveAt),
  });
}
