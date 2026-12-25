// The replay harness (CLAUDE.md §5.6, BUILD_PLAN M5): captured Trip Updates snapshots go
// through the live monitor's pure `step` on a fake clock, and out comes the exact sequence of
// notifications, with the text a phone would show.
//
// It runs each poll the way monitor-loop.ts does: load the stored state (taking a pending intent
// whose key is in the log), step, record the intent, send through an idempotent log keyed
// (plan, kind, sequence), then save. State goes through the same JSON and zod parsing as the
// database every poll, so a crash before or after sending can be replayed.
// Only loadSnapshots touches the disk.

import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { indexLive, NO_LIVE, type LiveIndex } from '@busward/gtfs/live';
import {
  INITIAL_STATE,
  step,
  type MessageKind,
  type MonitorState,
  type QuietHours,
  type StepInput,
  type Watch,
  type WatchOption,
} from '@busward/gtfs/monitor';
import { decodeTripUpdates, type TripUpdatesFeed } from '@busward/gtfs/rt';
import { transitDate } from '@busward/shared';
import { initialPollerState, isStale } from '../feeds/poller.ts';
import { MIN_POLL_INTERVAL_MS } from '../feeds/sources.ts';
import { alertText, offersMissed, type Names } from './alert-text.ts';
import { parseMonitorState, parseStoredOption } from './monitor-store.ts';

/** One captured Trip Updates feed; `name` is its folder (the capture's UTC stamp). */
export interface Snapshot {
  readonly name: string;
  readonly feed: TripUpdatesFeed;
}

/** One monitor tick: the fake clock and the newest feed the poller holds (null: none yet). */
export interface Poll {
  readonly now: Temporal.Instant;
  readonly snapshot: Snapshot | null;
}

/** The longest replay allowed, so a typo in `until` cannot spin for ever. */
const MAX_REPLAY_SECS = 24 * 3600;

/**
 * Read `<dir>/rt/<stamp>/tripUpdates.pb` (a fixture set) or `<dir>/<stamp>/tripUpdates.pb`
 * (data/captures/rt). Every snapshot folder must hold a valid Trip Updates feed.
 */
export async function loadSnapshots(dir: string): Promise<Snapshot[]> {
  const nested = join(dir, 'rt');
  const root = (await isDirectory(nested)) ? nested : dir;
  const names = (await readdir(root, { withFileTypes: true }))
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
  if (names.length === 0) throw new Error(`replay: no snapshot folders in ${root}`);
  const out: Snapshot[] = [];
  for (const name of names) {
    const bytes = new Uint8Array(await readFile(join(root, name, 'tripUpdates.pb')));
    try {
      out.push({ name, feed: decodeTripUpdates(bytes) });
    } catch (err) {
      throw new Error(`replay: snapshot ${name}: ${String(err)}`, { cause: err });
    }
  }
  return out;
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
}

/**
 * Polls every `everySecs` (default the poller's 30 s) from `from` to `until` inclusive
 * (default: the first and last snapshot's header times). Each poll holds the newest snapshot
 * whose header time is not after it, so a missing snapshot repeats the previous feed (as a
 * 304 would) and a long gap leaves the feed to go stale. Order of `snapshots` does not matter.
 */
export function pollsFrom(
  snapshots: readonly Snapshot[],
  opts: { from?: Temporal.Instant; until?: Temporal.Instant; everySecs?: number } = {},
): Poll[] {
  const sorted = [...snapshots].sort((a, b) =>
    Temporal.Instant.compare(a.feed.timestamp, b.feed.timestamp),
  );
  const first = sorted[0];
  const last = sorted.at(-1);
  if (first === undefined || last === undefined) throw new Error('replay: no snapshots');
  const every = opts.everySecs ?? MIN_POLL_INTERVAL_MS / 1000;
  if (!Number.isInteger(every) || every < 1) throw new Error('replay: everySecs must be ≥ 1');
  const from = opts.from ?? first.feed.timestamp;
  const until = opts.until ?? last.feed.timestamp;
  if (until.since(from).total('seconds') > MAX_REPLAY_SECS) {
    throw new Error('replay: more than 24 hours of polls');
  }

  const polls: Poll[] = [];
  let i = -1;
  for (
    let now = from;
    Temporal.Instant.compare(now, until) <= 0;
    now = now.add({ seconds: every })
  ) {
    for (
      let next = sorted[i + 1];
      next !== undefined && Temporal.Instant.compare(next.feed.timestamp, now) <= 0;
      next = sorted[i + 1]
    ) {
      i++;
    }
    polls.push({ now, snapshot: sorted[i] ?? null });
  }
  return polls;
}

/** The live data the monitor sees at a poll: none when the feed is missing or stale (§5.5). */
export function liveAt(poll: Poll, index: (feed: TripUpdatesFeed) => LiveIndex): LiveIndex {
  if (poll.snapshot === null) return NO_LIVE;
  const state = { ...initialPollerState<TripUpdatesFeed>(), latest: poll.snapshot.feed };
  return isStale(state, () => poll.now) ? NO_LIVE : index(poll.snapshot.feed);
}

/**
 * A commute option built from a captured trip's own `scheduled_time`s, for replays where no
 * matching static feed exists (live trip_ids match only the zip in force: CLAUDE.md §4.1).
 * Uses the first snapshot in which the trip lists both stops with scheduled times.
 */
export function optionFromFeed(
  snapshots: readonly Snapshot[],
  c: {
    tripId: string;
    fromStopId: string;
    toStopId: string;
    walkMin: number;
    campusWalkMin: number;
  },
): WatchOption {
  const sorted = [...snapshots].sort((a, b) =>
    Temporal.Instant.compare(a.feed.timestamp, b.feed.timestamp),
  );
  for (const { feed } of sorted) {
    // LTC sends each ADDED trip twice; the first entity wins, as in live.ts.
    const trip = feed.trips.find((t) => t.tripId === c.tripId);
    if (trip === undefined) continue;
    const from = trip.stops.find((s) => s.stopId === c.fromStopId);
    if (from === undefined) continue;
    const to = trip.stops.find(
      (s) => s.stopId === c.toStopId && s.stopSequence > from.stopSequence,
    );
    const departAt = (from.departure ?? from.arrival)?.scheduled ?? null;
    const arriveAt = (to?.arrival ?? to?.departure)?.scheduled ?? null;
    if (to === undefined || departAt === null || arriveAt === null) continue;
    return {
      legs: [
        {
          tripId: trip.tripId,
          routeId: trip.routeId,
          serviceDate: trip.startDate,
          fromStopId: from.stopId,
          toStopId: to.stopId,
          fromSeq: from.stopSequence,
          toSeq: to.stopSequence,
          departAt,
          arriveAt,
        },
      ],
      from: { stopId: from.stopId, walkMin: c.walkMin },
      to: { stopId: to.stopId, walkMin: c.campusWalkMin },
    };
  }
  throw new Error(
    `replay: no snapshot has trip ${c.tripId} from ${c.fromStopId} to ${c.toStopId} with scheduled times`,
  );
}

export interface ReplayCommute {
  readonly id: string;
  readonly watch: Watch;
  /** Default: not yet monitored. */
  readonly state?: MonitorState;
  readonly headsUpMin: number;
  readonly quietHours: QuietHours | null;
  /** Building code of the class, for the alert text. */
  readonly building: string;
}

export interface ReplayInput {
  readonly polls: readonly Poll[];
  /** All on one device (the daily cap counts across them). */
  readonly commutes: readonly ReplayCommute[];
  readonly names: Names;
  readonly findAlternative?: StepInput['findAlternative'];
  /**
   * Poll indexes at which the process dies after sending and before saving: the intent is
   * stored and the log holds the key, but the state after sending is never saved.
   */
  readonly crashAfterSend?: ReadonlySet<number>;
  /** Poll indexes at which the process dies after recording the intent, before sending. */
  readonly crashBeforeSend?: ReadonlySet<number>;
}

/** How the notifier treated a message (notifier.ts). */
export type ReplayStatus = 'sent' | 'suppressed' | 'duplicate';

export interface ReplayMessage {
  readonly at: Temporal.Instant;
  readonly planId: string;
  readonly kind: MessageKind;
  readonly sequence: number;
  readonly status: ReplayStatus;
  /** Why it was held back, when suppressed. */
  readonly held: 'quiet_hours' | 'cap' | null;
  readonly urgent: boolean;
  /** Carries the "I missed it" button (alert-text.ts offersMissed). */
  readonly missedAction: boolean;
  readonly title: string;
  readonly body: string;
}

export interface ReplayResult {
  /** Every message the monitor produced, in order, duplicates included. */
  readonly messages: readonly ReplayMessage[];
  /** Each commute's state after the last poll. */
  readonly states: ReadonlyMap<string, MonitorState>;
  readonly watches: ReadonlyMap<string, Watch>;
}

/** What commute_plans holds for a commute: JSON text, as the database returns it. */
interface Stored {
  readonly state: string;
  readonly primary: string;
  readonly backup: string | null;
  /** monitor.pending: the state after sending the message with this log key. */
  readonly pending: { readonly key: string; readonly next: Stored } | null;
}

const toStored = (state: MonitorState, watch: Watch): Stored => ({
  state: JSON.stringify(state),
  primary: JSON.stringify(watch.primary),
  backup: watch.backup === null ? null : JSON.stringify(watch.backup),
  pending: null,
});

const fromStored = (s: Stored, classStartAt: Temporal.Instant) => ({
  state: parseMonitorState(JSON.parse(s.state)),
  watch: {
    primary: parseStoredOption(JSON.parse(s.primary)),
    backup: s.backup === null ? null : parseStoredOption(JSON.parse(s.backup)),
    classStartAt,
  },
});

/** Run the polls through the monitor and record every notification. Pure. */
export function replay(input: ReplayInput): ReplayResult {
  const stored = new Map(
    input.commutes.map((c) => [c.id, toStored(c.state ?? INITIAL_STATE, c.watch)]),
  );
  const log = new Set<string>();
  const messages: ReplayMessage[] = [];
  const indexes = new Map<TripUpdatesFeed, LiveIndex>();
  const index = (feed: TripUpdatesFeed) => {
    let i = indexes.get(feed);
    if (i === undefined) indexes.set(feed, (i = indexLive(feed)));
    return i;
  };

  let prev: number | null = null;
  input.polls.forEach((poll, pollIndex) => {
    if (prev !== null && poll.now.epochMilliseconds < prev) {
      throw new Error(`replay: the clock goes backwards at poll ${String(pollIndex)}`);
    }
    prev = poll.now.epochMilliseconds;
    const live = liveAt(poll, index);
    const crash = input.crashAfterSend?.has(pollIndex) ?? false;
    const crashEarly = input.crashBeforeSend?.has(pollIndex) ?? false;

    for (const c of input.commutes) {
      const row = stored.get(c.id);
      if (row === undefined) throw new Error(`replay: lost commute ${c.id}`);
      // monitor-store.ts: a pending intent counts once its key is in the log.
      const saved = row.pending !== null && log.has(row.pending.key) ? row.pending.next : row;
      const { state, watch } = fromStored(saved, c.watch.classStartAt);
      const today = transitDate(poll.now);
      const sentToday = messages.filter(
        (m) => m.status === 'sent' && transitDate(m.at).equals(today),
      ).length;
      const r = step(state, watch, {
        now: poll.now,
        live,
        headsUpMin: c.headsUpMin,
        quietHours: c.quietHours,
        sentToday,
        ...(input.findAlternative === undefined ? {} : { findAlternative: input.findAlternative }),
      });
      const m = r.message;
      if (m !== null) {
        const text = alertText(m, {
          names: input.names,
          building: c.building,
          classStartAt: watch.classStartAt,
          now: poll.now,
        });
        const key = `${c.id}|${m.kind}|${String(m.sequence)}`;
        stored.set(c.id, { ...saved, pending: { key, next: toStored(r.state, r.watch) } });
        if (crashEarly) continue;
        // notification_log: insert first; a key already there means "do not send" (§5.4).
        const status: ReplayStatus = log.has(key)
          ? 'duplicate'
          : m.held === null
            ? 'sent'
            : 'suppressed';
        log.add(key);
        messages.push({
          at: poll.now,
          planId: c.id,
          kind: m.kind,
          sequence: m.sequence,
          status,
          held: m.held,
          urgent: m.urgent,
          missedAction: offersMissed(m, r.state.phase),
          ...text,
        });
      }
      // The crashes are around a send; a poll that sends nothing saves as usual.
      if (m === null || (!crash && !crashEarly)) stored.set(c.id, toStored(r.state, r.watch));
    }
  });

  const states = new Map<string, MonitorState>();
  const watches = new Map<string, Watch>();
  for (const c of input.commutes) {
    const row = stored.get(c.id);
    if (row === undefined) continue;
    const saved = row.pending !== null && log.has(row.pending.key) ? row.pending.next : row;
    const { state, watch } = fromStored(saved, c.watch.classStartAt);
    states.set(c.id, state);
    watches.set(c.id, watch);
  }
  return { messages, states, watches };
}

/** One line per message, e.g. "00:33:30Z heads_up#0 sent | Leave in 3 min | Route 10 at …". */
export function formatMessage(m: ReplayMessage): string {
  const held = m.held === null ? '' : ` (${m.held})`;
  return `${m.at.toString().slice(11, 19)}Z ${m.kind}#${String(m.sequence)} ${m.status}${held} | ${m.title} | ${m.body}`;
}
