import type { StopsResponse } from '@busward/shared';

export type Stop = StopsResponse['stops'][number];

interface IndexedStop {
  stop: Stop;
  /** Normalised name words, e.g. "richmond at cheapside nb 1464". */
  words: readonly string[];
}

/** Stops prepared once for searching as the student types (on the device, CLAUDE.md §2.3). */
export interface StopIndex {
  readonly entries: readonly IndexedStop[];
}

/**
 * Lower case, accents removed, "&" read as "and", everything else that is not a letter or digit
 * treated as a space. "St. James" and "st james" compare equal.
 */
export function normaliseWords(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== '');
}

export function buildStopIndex(stops: readonly Stop[]): StopIndex {
  return { entries: stops.map((stop) => ({ stop, words: normaliseWords(stop.name) })) };
}

/** Lower rank sorts first. */
const Rank = { CodeExact: 0, CodePrefix: 1, NameStart: 2, NameWords: 3 } as const;
type Rank = (typeof Rank)[keyof typeof Rank];

function rank(entry: IndexedStop, query: readonly string[], code: string | null): Rank | null {
  const stopCode = entry.stop.code;
  if (code !== null && stopCode !== null) {
    if (stopCode === code) return Rank.CodeExact;
    if (stopCode.startsWith(code)) return Rank.CodePrefix;
  }
  // Every query word must start some word of the name, each name word used once, in any order.
  // Longest first: a word matched by a longer query word also matches any shorter one that is
  // its prefix, so this greedy choice never blocks a match ("ri r" in "Rich Road").
  const unused = [...entry.words];
  for (const q of [...query].sort((a, b) => b.length - a.length)) {
    const at = unused.findIndex((w) => w.startsWith(q));
    if (at === -1) return null;
    unused.splice(at, 1);
  }
  const first = query[0];
  return first !== undefined && entry.words[0]?.startsWith(first) === true
    ? Rank.NameStart
    : Rank.NameWords;
}

/**
 * Stops matching what the student typed: a stop code (the number on the stop sign, with or
 * without "#") or words of the name. Code matches come first (exact, then prefix), then names
 * that start with the first word typed, then other name matches; ties by name, then stop ID.
 */
export function searchStops(index: StopIndex, text: string, limit = 20): Stop[] {
  const query = normaliseWords(text);
  if (query.length === 0 || limit <= 0) return [];
  const only = query.length === 1 ? query[0] : undefined;
  const code = only !== undefined && /^\d+$/.test(only) ? only : null;

  const hits: { stop: Stop; rank: Rank }[] = [];
  for (const entry of index.entries) {
    const r = rank(entry, query, code);
    if (r !== null) hits.push({ stop: entry.stop, rank: r });
  }
  hits.sort(
    (a, b) =>
      a.rank - b.rank ||
      a.stop.name.localeCompare(b.stop.name) ||
      (a.stop.stop_id < b.stop.stop_id ? -1 : a.stop.stop_id > b.stop.stop_id ? 1 : 0),
  );
  return hits.slice(0, limit).map((h) => h.stop);
}
