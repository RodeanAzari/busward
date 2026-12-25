import type { TodayForecast, TodayOption } from '@busward/shared';
import type { DepartureStatus } from '../components/pill';

// What to show for one bus: its times and how sure they are. GET /v1/today carries the plan's
// timetabled times, and `monitor.forecast` once the server's live monitor has started on the
// commute: the same forecast its next alert is based on, so the screen and the push agree
// (DECISIONS.md 2026-11-26). Without a forecast every time is the timetable's and says so; a
// scheduled time is never shown as live (CLAUDE.md §5.5).

export type LiveInfo =
  | { readonly kind: 'live'; readonly delaySecs: number }
  | { readonly kind: 'scheduled' }
  /** LTC cancelled the trip; the monitor switches to another bus on its next tick (§5.3). */
  | { readonly kind: 'cancelled' }
  /** The bus will not stop where the student needs it. */
  | { readonly kind: 'skipped' }
  /** A later bus leaves before the earlier one gets to the transfer stop. */
  | { readonly kind: 'transfer' }
  /** The bus has already left the boarding stop. */
  | { readonly kind: 'passed' };

/** One bus to show. Times are ISO instants. */
export interface ShownBus {
  readonly option: TodayOption;
  /** When to leave: departure − walk − 1 min margin (§5.3). */
  readonly leaveAt: string;
  /** Departure from the boarding stop. */
  readonly departsAt: string;
  readonly doorArrivalAt: string;
  readonly live: LiveInfo;
}

/** The plan alone: timetabled times, labelled scheduled. */
export function scheduledBus(option: TodayOption): ShownBus {
  return {
    option,
    leaveAt: option.leave_at,
    departsAt: option.legs[0]?.depart_at ?? option.leave_at,
    doorArrivalAt: option.door_arrival_at,
    live: { kind: 'scheduled' },
  };
}

/** `option` with the monitor's forecast for it. `option` is the monitor's (timetabled) bus. */
export function forecastBus(option: TodayOption, f: TodayForecast): ShownBus {
  return {
    option,
    leaveAt: f.leave_at,
    departsAt: f.departs_at,
    doorArrivalAt: f.door_arrival_at,
    live: liveOf(option, f),
  };
}

function liveOf(option: TodayOption, f: TodayForecast): LiveInfo {
  switch (f.problem) {
    case 'canceled':
      return { kind: 'cancelled' };
    case 'skipped':
    case 'transfer':
    case 'passed':
      return { kind: f.problem };
    case null:
      break;
  }
  if (f.time_source !== 'live') return { kind: 'scheduled' };
  const scheduled = option.legs[0]?.depart_at;
  const delaySecs =
    scheduled === undefined
      ? Number.NaN
      : Math.round((Date.parse(f.departs_at) - Date.parse(scheduled)) / 1000);
  return Number.isFinite(delaySecs) ? { kind: 'live', delaySecs } : { kind: 'scheduled' };
}

/** For StatusPill. Null for the problems, which get their own words. */
export function departureStatus(live: LiveInfo): DepartureStatus | null {
  switch (live.kind) {
    case 'live':
      return { source: 'live', delayMinutes: Math.round(live.delaySecs / 60) };
    case 'scheduled':
      return { source: 'scheduled' };
    default:
      return null;
  }
}
