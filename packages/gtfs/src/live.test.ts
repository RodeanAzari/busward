import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { indexLive, NO_LIVE, type LiveStop } from './live.ts';
import { decodeTripUpdates } from './rt.ts';

// Real snapshots (fixture ltc/2026-11-25, routes 02, 04, 10, 17). Expected values were read from
// the decoded feed with a throwaway script, not from this code.
const snapshot = (stamp: string) =>
  indexLive(
    decodeTripUpdates(
      new Uint8Array(
        readFileSync(
          new URL(
            `../../../data/fixtures/ltc/2026-11-25/rt/${stamp}/tripUpdates.pb`,
            import.meta.url,
          ),
        ),
      ),
    ),
  );
const first = snapshot('2026-11-26T00-33-41Z');
const later = snapshot('2026-11-26T00-35-13Z');
const day = Temporal.PlainDate.from('2026-11-25');

const show = (s: LiveStop) =>
  s.kind === 'predicted'
    ? { kind: s.kind, departAt: s.departAt.toString(), arriveAt: s.arriveAt.toString() }
    : s;

describe('indexLive on real LTC snapshots', () => {
  it('gives the prediction for a stop still ahead of the bus', () => {
    // Trip 2385756 (route 02): first listed stop is seq 3 WESTLAM2, departure 00:34:08Z.
    expect(show(first.at('2385756', day, 3, 'WESTLAM2'))).toEqual({
      kind: 'predicted',
      departAt: '2026-11-26T00:34:08Z',
      arriveAt: '2026-11-26T00:34:08Z',
    });
  });

  it('says a stop the bus has left is passed', () => {
    // The 2026-11-25 schedule was never archived, so seq 2's stop_id is unknown; a passed stop
    // is decided by sequence alone (no update to compare stop_ids with).
    expect(first.at('2385756', day, 2, 'UNKNOWN')).toEqual({ kind: 'passed' });
    // 90 s later seq 3 has dropped out and seq 4 WESTSAR2 leads, departing 00:35:59Z.
    expect(later.at('2385756', day, 3, 'WESTLAM2')).toEqual({ kind: 'passed' });
    expect(show(later.at('2385756', day, 4, 'WESTSAR2'))).toMatchObject({
      departAt: '2026-11-26T00:35:59Z',
    });
  });

  it('keeps arrival and departure apart when they differ (layover)', () => {
    // Trip 2388022 (route 10) seq 50 WHITOMA4: arrival 00:28:17Z, departure 00:41:40Z.
    expect(show(first.at('2388022', day, 50, 'WHITOMA4'))).toEqual({
      kind: 'predicted',
      departAt: '2026-11-26T00:41:40Z',
      arriveAt: '2026-11-26T00:28:17Z',
    });
  });

  it('reports a cancelled trip at every stop', () => {
    // Trip 2390521 (route 17) is CANCELED with all 66 stops SKIPPED.
    expect(first.at('2390521', day, 1, 'BYBAGRIF')).toEqual({ kind: 'canceled' });
    expect(first.at('2390521', day, 40, 'OXFOELL1')).toEqual({ kind: 'canceled' });
  });

  it('reports a skipped stop', () => {
    // Trip 2390582 (route 17): seq 29 OXFOWIL2 is SKIPPED (no times).
    expect(first.at('2390582', day, 29, 'OXFOWIL2')).toEqual({ kind: 'skipped' });
  });

  it('has nothing for a trip not in the feed, or the same trip on another service date', () => {
    expect(first.at('9999999', day, 3, 'WESTLAM2')).toEqual({ kind: 'none' });
    expect(first.at('2385756', day.add({ days: 1 }), 3, 'WESTLAM2')).toEqual({ kind: 'none' });
  });

  it('reads an ADDED trip sent twice (ADDED + DUPLICATED) once', () => {
    // Trip 2386456 (route 04): seq 41 CHIDCHID departure 00:34:24Z in both copies.
    expect(show(first.at('2386456', day, 41, 'CHIDCHID'))).toMatchObject({
      departAt: '2026-11-26T00:34:24Z',
    });
  });
});

describe('indexLive edge cases', () => {
  const at = Temporal.Instant.from('2026-11-26T00:33:30Z');
  it('a trip with no stop updates says nothing about its stops', () => {
    const live = indexLive({
      timestamp: at,
      rejected: 0,
      trips: [
        {
          tripId: 'T',
          routeId: 'R',
          directionId: 0,
          startDate: day,
          relationship: 'SCHEDULED',
          hasVehicle: true,
          stops: [],
        },
      ],
    });
    expect(live.at('T', day, 1, 'S')).toEqual({ kind: 'none' });
  });

  it('NO_LIVE falls back to the schedule everywhere', () => {
    expect(NO_LIVE.at('2385756', day, 3, 'WESTLAM2')).toEqual({ kind: 'none' });
  });
});
