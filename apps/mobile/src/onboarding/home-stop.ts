import { searchStops, type Stop, type StopIndex } from '../api/stop-search';
import { walkMinutes } from '../components/stepper';

/** How many matches the list shows; more typing narrows it. */
export const RESULT_LIMIT = 8;

export interface StopRow {
  stop: Stop;
  selected: boolean;
}

/**
 * The rows under the search box. The chosen stop stays first in the list even when the text no
 * longer matches it, so the student always sees what Continue will save.
 */
export function stopRows(
  index: StopIndex,
  query: string,
  selectedId: string | null,
  limit = RESULT_LIMIT,
): StopRow[] {
  const selected =
    selectedId === null
      ? undefined
      : index.entries.find((e) => e.stop.stop_id === selectedId)?.stop;
  const matches = searchStops(index, query, limit).filter((s) => s.stop_id !== selectedId);
  const rows = matches.map((stop) => ({ stop, selected: false }));
  if (selected === undefined) return rows;
  return [{ stop: selected, selected: true }, ...rows.slice(0, Math.max(0, limit - 1))];
}

/** Continue saves a stop, so it needs one picked and a walk time the server accepts. */
export function canContinueHomeStop(selectedId: string | null, walk: number): boolean {
  return (
    selectedId !== null &&
    Number.isInteger(walk) &&
    walk >= walkMinutes.min &&
    walk <= walkMinutes.max
  );
}
