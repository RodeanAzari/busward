import type { ScheduleItemInput } from '@busward/shared';
import { toRequest, type PreviewRow } from './to-items';

// Saving the confirmed rows (CLAUDE.md §6: nothing reaches the server before the student taps
// Save). One POST /v1/schedule-items per row, one at a time, stopping at the first failure so
// the student is told exactly how many were saved and can retry the rest.

export interface SaveOutcome {
  /** Keys of the rows the server saved, in order. */
  readonly savedKeys: readonly string[];
  /** The first failure; the rows after it were not tried. Null when every row was saved. */
  readonly error: unknown;
  readonly failed: boolean;
}

export async function saveRows(
  rows: readonly PreviewRow[],
  create: (item: ScheduleItemInput) => Promise<unknown>,
): Promise<SaveOutcome> {
  const savedKeys: string[] = [];
  for (const row of rows) {
    if (!row.include) continue;
    try {
      await create(toRequest(row));
    } catch (error) {
      return { savedKeys, error, failed: true };
    }
    savedKeys.push(row.key);
  }
  return { savedKeys, error: null, failed: false };
}
