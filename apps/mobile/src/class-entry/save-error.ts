import { MAX_SCHEDULE_ITEMS } from '@busward/shared';
import { ApiClientError } from '../api/errors';
import { strings } from '../strings';
import { fill } from '../strings/format';

/**
 * What to tell the student when saving or deleting a class fails. The form stays as typed, so
 * they can try again. `bad_response` and `invalid_request` are bugs, reported as "something
 * went wrong" rather than explained.
 */
export function saveErrorMessage(error: unknown, action: 'save' | 'delete'): string {
  const s = strings.classEntry.serverErrors;
  const other = action === 'save' ? s.other : s.deleteOther;
  if (!(error instanceof ApiClientError)) return other;
  switch (error.kind) {
    case 'network':
    case 'timeout':
      return s.offline;
    case 'http':
      if (error.code === 'limit_reached') return fill(s.limit, { max: MAX_SCHEDULE_ITEMS });
      if (error.status === 404) return s.gone;
      if (error.status === 429) return s.rateLimited;
      return other;
    default:
      return other;
  }
}
