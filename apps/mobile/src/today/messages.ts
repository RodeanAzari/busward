import { strings } from '../strings';
import { isOffline } from './screen-state';
import { ApiClientError } from '../api/errors';

// What to tell the student when a skip or "I missed it" fails (server codes from
// apps/server/src/api/skips.ts and missed.ts).

const s = strings.today;

export function skipErrorMessage(error: unknown): string {
  if (isOffline(error)) return s.skipError.offline;
  if (error instanceof ApiClientError && error.code === 'too_late') return s.skipError.tooLate;
  return s.skipError.other;
}

export function missedErrorMessage(error: unknown): string {
  const m = s.trip.missedError;
  if (isOffline(error)) return m.offline;
  if (error instanceof ApiClientError) {
    if (error.code === 'plan_changed') return m.changed;
    if (error.code === 'monitor_unavailable') return m.unavailable;
  }
  return m.other;
}
