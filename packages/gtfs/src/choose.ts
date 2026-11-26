// Picking primary, backup and safe options, and the trip home (CLAUDE.md §5.2 step 5, §2.4 #6).

import type { Option } from './search.ts';

/** §5.2: prefer direct unless the transfer lets the student leave this much later. */
export const PREFER_DIRECT_SECS = 10 * 60;
/** Default (DECISIONS 2026-11-25 M4): never recommend arriving more than 90 min early. */
export const MAX_EARLY_SECS = 90 * 60;
/** Default: how many next buses home to list. */
export const RETURN_OPTIONS = 3;

export interface Backup {
  readonly option: Option;
  /** Minutes after the class start, rounded up; 0 if it still arrives in time. */
  readonly minutesLate: number;
}

export interface OutboundChoice {
  readonly primary: Option;
  readonly backup: Backup | null;
  readonly safe: Option | null;
}

const firstTrip = (o: Option) => o.legs[0].tripId;
const sharesBus = (a: Option, b: Option) =>
  a.legs.some((x) => b.legs.some((y) => x.tripId === y.tripId));

/** Latest leave (ties: earlier arrival). */
function latest(options: readonly Option[]): Option | null {
  let best: Option | null = null;
  for (const o of options) {
    if (
      best === null ||
      o.leaveSecs > best.leaveSecs ||
      (o.leaveSecs === best.leaveSecs && o.doorArrivalSecs < best.doorArrivalSecs)
    ) {
      best = o;
    }
  }
  return best;
}

/** Latest option, preferring direct unless a transfer leaves PREFER_DIRECT_SECS later. */
function pick(options: readonly Option[]): Option | null {
  const direct = latest(options.filter((o) => o.kind === 'direct'));
  const transfer = latest(options.filter((o) => o.kind === 'transfer'));
  if (direct === null) return transfer;
  if (transfer === null) return direct;
  return transfer.leaveSecs >= direct.leaveSecs + PREFER_DIRECT_SECS ? transfer : direct;
}

/** Earliest arrival (ties: direct, then later leave). */
export function earliest(options: readonly Option[]): Option | null {
  let best: Option | null = null;
  for (const o of options) {
    if (best === null) best = o;
    else if (o.doorArrivalSecs !== best.doorArrivalSecs) {
      if (o.doorArrivalSecs < best.doorArrivalSecs) best = o;
    } else if (o.kind !== best.kind) {
      if (o.kind === 'direct') best = o;
    } else if (o.leaveSecs > best.leaveSecs) best = o;
  }
  return best;
}

/**
 * §5.2 step 5. Primary: the latest departure arriving by `targetSecs` (and no more than
 * MAX_EARLY_SECS before it). Backup: if the primary's bus is missed, the earliest arrival
 * among options leaving later on another bus. Safe: the latest earlier option sharing no
 * bus with the primary. Null when nothing arrives in time (NO_ROUTE).
 */
export function chooseOutbound(
  options: readonly Option[],
  targetSecs: number,
  classStartSecs: number,
): OutboundChoice | null {
  const fits = options.filter(
    (o) => o.doorArrivalSecs <= targetSecs && o.doorArrivalSecs >= targetSecs - MAX_EARLY_SECS,
  );
  const primary = pick(fits);
  if (primary === null) return null;

  const next = earliest(
    options.filter((o) => o.leaveSecs > primary.leaveSecs && firstTrip(o) !== firstTrip(primary)),
  );
  const backup =
    next === null
      ? null
      : {
          option: next,
          minutesLate: Math.max(0, Math.ceil((next.doorArrivalSecs - classStartSecs) / 60)),
        };
  const safe = pick(fits.filter((o) => o.leaveSecs < primary.leaveSecs && !sharesBus(o, primary)));
  return { primary, backup, safe };
}

export interface ReturnChoice {
  /** Up to RETURN_OPTIONS options, one per first bus, by arrival home. */
  readonly next: readonly Option[];
  /** The latest departure that still gets home on this service day. */
  readonly lastBus: Option;
}

/** §2.4 #6: buses home leaving no earlier than `readySecs` (when the last class ends). */
export function chooseReturn(options: readonly Option[], readySecs: number): ReturnChoice | null {
  const usable = options.filter((o) => o.leaveSecs >= readySecs);
  const byBus = new Map<string, Option[]>();
  for (const o of usable) {
    const list = byBus.get(firstTrip(o));
    if (list) list.push(o);
    else byBus.set(firstTrip(o), [o]);
  }
  const perBus = [...byBus.values()]
    .map((list) => earliest(list))
    .filter((o): o is Option => o !== null)
    .sort((a, b) => a.doorArrivalSecs - b.doorArrivalSecs || b.leaveSecs - a.leaveSecs);
  const lastBus = latest(usable);
  if (lastBus === null) return null;
  return { next: perBus.slice(0, RETURN_OPTIONS), lastBus };
}
