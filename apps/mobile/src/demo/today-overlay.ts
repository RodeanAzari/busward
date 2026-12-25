import type { Skip, TodayResponse } from '@busward/shared';

// What the reviewer's taps change on the recorded Today screen (demo mode keeps no server). A
// skip and "I missed it" are shown the way the server would answer them; nothing else changes
// the recorded commutes (a pause or an edited class shows on Schedule and Settings only).

type Commute = TodayResponse['commutes'][number];

export interface TodayOverlay {
  /** Commutes skipped with "Skip" on Today (a return trip has no skip row of its own). */
  readonly skippedPlans: ReadonlySet<string>;
  /** Commutes where the student tapped "I missed it". */
  readonly missedPlans: ReadonlySet<string>;
  readonly skips: readonly Skip[];
}

function isSkipped(c: Commute, date: string, o: TodayOverlay): boolean {
  if (o.skippedPlans.has(c.id)) return true;
  return o.skips.some((s) => s.date === date && (s.item_id === null || s.item_id === c.item_id));
}

/**
 * "I missed it" (§5.3): the backup becomes the bus, as the server's re-plan does. With no
 * usable backup the commute has nothing left, as the server's EXPIRED answer says.
 */
function missed(c: Commute): Commute {
  const m = c.monitor;
  if (m !== null && m !== undefined) {
    if (m.backup === null || m.forecast.backup === null) {
      return { ...c, monitor: { ...m, phase: 'EXPIRED' } };
    }
    return {
      ...c,
      monitor: {
        ...m,
        phase: 'REPLANNED',
        primary: m.backup.option,
        backup: null,
        forecast: { ...m.forecast, primary: m.forecast.backup, backup: null },
      },
    };
  }
  if (c.backup === null) return { ...c, state: 'EXPIRED' };
  return {
    ...c,
    state: 'REPLANNED',
    primary: c.backup.option,
    leave_at: c.backup.option.leave_at,
    backup: null,
  };
}

export function applyOverlay(today: TodayResponse, o: TodayOverlay): TodayResponse {
  return {
    ...today,
    commutes: today.commutes.map((c) => {
      if (isSkipped(c, today.date, o)) return { ...c, state: 'SKIPPED', monitor: null };
      return c.kind === 'outbound' && o.missedPlans.has(c.id) ? missed(c) : c;
    }),
  };
}

/** The state and leave time POST /plans/:id/missed answers with, from the overlaid commute. */
export function missedAnswer(c: Commute): { state: string; leave_at: string | null } {
  const m = c.monitor;
  return m === null || m === undefined
    ? { state: c.state, leave_at: c.leave_at }
    : { state: m.phase, leave_at: m.forecast.primary.leave_at };
}
