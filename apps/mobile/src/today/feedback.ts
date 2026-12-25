import type { FeedbackRequest, TodayResponse } from '@busward/shared';
import { createStore } from 'zustand/vanilla';
import { ApiClientError } from '../api/errors';
import { viewCommute, type Commute } from './view-model';

// "Was this alert right?" on Today (CLAUDE.md §2.4 item 12). Pure parts; the card is in
// FeedbackPrompt.tsx and the phone storage in feedback-storage.ts. The server keeps one answer
// per plan; the phone remembers which plans it has answered or dismissed, so it asks once.

export type Verdict = FeedbackRequest['verdict'];

/** The answers, in the order shown. */
export const VERDICTS: readonly Verdict[] = ['right', 'bus_late', 'bus_full', 'bus_never_came'];

/**
 * The commute to ask about, or null. Only today's trips to class that the student was alerted
 * about (the monitor recorded a heads-up or leave alert) and that are over: the same moment the
 * Today screen stops showing them (viewCommute "finished"). Trips home get no alerts, and a
 * skipped or no-route commute had no alert to judge. Of several, the latest. `handled` is
 * null until the phone's memory is read, so the card never shows and then vanishes.
 */
export function feedbackCommute(
  today: TodayResponse,
  handled: ReadonlySet<string> | null,
  now: number,
): Commute | null {
  if (handled === null) return null;
  let found: Commute | null = null;
  for (const c of today.commutes) {
    if (c.kind !== 'outbound' || c.state === 'SKIPPED' || c.state === 'NO_ROUTE') continue;
    if (c.monitor === null || c.monitor === undefined || c.monitor.told === null) continue;
    if (handled.has(c.id)) continue;
    if (viewCommute(c, undefined, now).status !== 'finished') continue;
    if (found === null || Date.parse(c.target_at) >= Date.parse(found.target_at)) found = c;
  }
  return found;
}

/**
 * After a failed send: `retry` offers to try again; `forget` stops asking about this plan. A
 * 404 means the server no longer has the plan (re-planned or purged), so retrying cannot work.
 */
export function afterFailure(error: unknown): 'retry' | 'forget' {
  return error instanceof ApiClientError && error.kind === 'http' && error.status === 404
    ? 'forget'
    : 'retry';
}

/** How many plan IDs the phone keeps: a day has a few commutes, so this spans several days. */
export const REMEMBERED_PLANS = 20;

/** The stored list with `planId` added last, oldest dropped past the limit. */
export function rememberPlan(list: readonly string[], planId: string): string[] {
  return [...list.filter((id) => id !== planId), planId].slice(-REMEMBERED_PLANS);
}

/** The stored value, or an empty list for anything that is not a list of strings. */
export function parseRemembered(raw: string | null): string[] {
  if (raw === null) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : [];
  } catch {
    return [];
  }
}

/** Where the answered plan IDs are kept on the phone (random IDs only, nothing personal). */
export interface FeedbackStorage {
  read(): Promise<string | null>;
  write(value: string): Promise<void>;
  /** "Delete my data" (§9): removes the stored list. */
  clear(): Promise<void>;
}

export interface FeedbackMemoryState {
  /** Plans answered or dismissed on this phone; null until read (or if the read failed). */
  readonly handled: ReadonlySet<string> | null;
}

/**
 * The answered plans, read once and kept in memory. A failed read leaves `handled` null, so
 * the card stays hidden: a storage fault must not ask again on every launch (never nag). A
 * failed write still hides the card for this session.
 */
export function createFeedbackMemory(storage: FeedbackStorage) {
  const store = createStore<FeedbackMemoryState>()(() => ({ handled: null }));
  let list: string[] = [];
  let loading: Promise<void> | null = null;
  const memory = {
    store,
    /** Reads storage the first time it is called; later calls do nothing. */
    load(): Promise<void> {
      loading ??= storage.read().then(
        (raw) => {
          list = parseRemembered(raw);
          store.setState({ handled: new Set(list) });
        },
        () => undefined,
      );
      return loading;
    },
    /**
     * Never ask about `planId` again. Only reachable once loaded (the card is hidden before),
     * so the write never drops what was stored. Rejects only if storage failed to save it.
     */
    remember(planId: string): Promise<void> {
      list = rememberPlan(list, planId);
      store.setState({ handled: new Set(list) });
      return storage.write(JSON.stringify(list));
    },
    /**
     * `remember` for an answer given outside the card (a notification button), when storage may
     * not have been read yet. If it cannot be read, nothing is written: that would drop the
     * plans stored there. The card stays hidden this session either way.
     */
    async rememberOnceLoaded(planId: string): Promise<void> {
      await memory.load();
      if (store.getState().handled !== null) await memory.remember(planId);
    },
    /** "Delete my data" (§9): forget every plan, in memory and in storage. */
    clear(): Promise<void> {
      list = [];
      store.setState({ handled: new Set() });
      return storage.clear();
    },
  };
  return memory;
}

export type FeedbackMemory = ReturnType<typeof createFeedbackMemory>;

/** An in-memory storage, for tests. */
export function memoryFeedbackStorage(initial: string | null = null) {
  const s = {
    saved: initial,
    read: () => Promise.resolve(s.saved),
    write: (value: string) => {
      s.saved = value;
      return Promise.resolve();
    },
    clear: () => {
      s.saved = null;
      return Promise.resolve();
    },
  };
  return s;
}
