import { describe, expect, it } from 'vitest';
import { buildStopIndex, type Stop } from '../api/stop-search';
import { canContinueHomeStop, stopRows } from './home-stop';

// Names from the real LTC feed (data/fixtures/ltc/2026-11-25), as in stop-search.test.ts.
const stop = (stop_id: string, code: string | null, name: string): Stop => ({
  stop_id,
  code,
  name,
  lat: 43,
  lon: -81.27,
});
const index = buildStopIndex([
  stop('RICHCHE1', '1464', 'Richmond at Cheapside NB - #1464'),
  stop('RICHCHE2', '1465', 'Richmond at Cheapside SB - #1465'),
  stop('RICHJAM1', '1486', 'Richmond at St. James NB - #1486'),
  stop('KINGRICH', '1086', 'King at Richmond EB - #1086'),
  stop('ALUMHAL1', '141', 'Alumni Hall EB - #141'),
]);
const rows = (q: string, selected: string | null, limit?: number) =>
  stopRows(index, q, selected, limit).map((r) => `${r.stop.stop_id}${r.selected ? '*' : ''}`);

describe('stopRows', () => {
  it('lists matches in search order, none selected', () => {
    expect(rows('richmond', null)).toEqual(['RICHCHE1', 'RICHCHE2', 'RICHJAM1', 'KINGRICH']);
  });

  it('marks the chosen stop and shows it first, once', () => {
    expect(rows('richmond', 'RICHJAM1')).toEqual(['RICHJAM1*', 'RICHCHE1', 'RICHCHE2', 'KINGRICH']);
  });

  it('keeps the chosen stop visible when the text no longer matches it', () => {
    expect(rows('alumni', 'RICHCHE2')).toEqual(['RICHCHE2*', 'ALUMHAL1']);
    expect(rows('', 'RICHCHE2')).toEqual(['RICHCHE2*']);
  });

  it('never shows more than the limit, the chosen stop included', () => {
    expect(rows('richmond', null, 2)).toEqual(['RICHCHE1', 'RICHCHE2']);
    expect(rows('richmond', 'KINGRICH', 2)).toEqual(['KINGRICH*', 'RICHCHE1']);
  });

  it('shows nothing for empty text and no choice, or a choice no longer in the feed', () => {
    expect(rows('', null)).toEqual([]);
    expect(rows('', 'GONE')).toEqual([]);
  });
});

describe('canContinueHomeStop', () => {
  it('needs a stop', () => {
    expect(canContinueHomeStop(null, 4)).toBe(false);
    expect(canContinueHomeStop('RICHCHE2', 4)).toBe(true);
  });

  it('accepts exactly the walk times the server accepts (whole minutes, 0–60)', () => {
    expect(canContinueHomeStop('RICHCHE2', 0)).toBe(true);
    expect(canContinueHomeStop('RICHCHE2', 60)).toBe(true);
    expect(canContinueHomeStop('RICHCHE2', -1)).toBe(false);
    expect(canContinueHomeStop('RICHCHE2', 61)).toBe(false);
    expect(canContinueHomeStop('RICHCHE2', 4.5)).toBe(false);
  });
});
