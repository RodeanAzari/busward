// When to email about one check: once when it has failed twice in a row, once when it recovers.

export interface CheckState {
  /** Failures in a row, counted up to FAILS_BEFORE_ALERT. */
  readonly fails: number;
  /** A "down" email went out and no "recovered" email has followed. */
  readonly alerted: boolean;
}

/** One failure can be a deploy or a network blip (DECISIONS 2026-12-08: two in a row). */
export const FAILS_BEFORE_ALERT = 2;

export const HEALTHY: CheckState = { fails: 0, alerted: false };

export function afterCheck(
  before: CheckState,
  ok: boolean,
): { state: CheckState; email: 'down' | 'recovered' | null } {
  if (ok) return { state: HEALTHY, email: before.alerted ? 'recovered' : null };
  const fails = Math.min(before.fails + 1, FAILS_BEFORE_ALERT);
  const alert = fails >= FAILS_BEFORE_ALERT;
  return { state: { fails, alerted: alert }, email: alert && !before.alerted ? 'down' : null };
}
