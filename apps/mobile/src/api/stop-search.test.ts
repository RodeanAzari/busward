import { describe, expect, it } from 'vitest';
import { buildStopIndex, normaliseWords, searchStops, type Stop } from './stop-search';

// Rows copied from the real LTC static feed (data/fixtures/ltc/2026-11-25/static.zip, stops.txt),
// including its quirks: a "- #<code>" suffix, double spaces, "&", "St." and a stop with no code.
const stop = (stop_id: string, code: string | null, name: string): Stop => ({
  stop_id,
  code,
  name,
  lat: 43,
  lon: -81.27,
});

const STOPS: Stop[] = [
  stop('RICHCHE1', '1464', 'Richmond at Cheapside NB - #1464'),
  stop('RICHCHE2', '1465', 'Richmond at Cheapside SB - #1465'),
  stop('RICHJAM1', '1486', 'Richmond at St. James NB - #1486'),
  stop('KINGRICH', '1086', 'King at Richmond EB - #1086'),
  stop('ALUMHAL1', '141', 'Alumni Hall EB - #141'),
  stop('NATSCI', '1222', 'Natural Science - #1222'),
  stop('WESTLAM2', '1996', 'Western at Lambton  SB - #1996'),
  stop('OXFOGRAC', '1303', 'Oxford & Grace St WB - #1303'),
  stop('MASOSTO4', '1143', 'Masonville Place Stop #4 - #1143'),
  stop('TDUNFLO1', null, 'Dundas at Florence EB (Temp Stop)'),
];
const index = buildStopIndex(STOPS);
const ids = (q: string, limit?: number) => searchStops(index, q, limit).map((s) => s.stop_id);

describe('normaliseWords', () => {
  it('ignores case, accents and punctuation, and reads & as "and"', () => {
    expect(normaliseWords('Richmond at St. James NB - #1486')).toEqual([
      'richmond',
      'at',
      'st',
      'james',
      'nb',
      '1486',
    ]);
    expect(normaliseWords('Oxford & Grace')).toEqual(['oxford', 'and', 'grace']);
    expect(normaliseWords('  Montréal  ')).toEqual(['montreal']);
    expect(normaliseWords(' - # ')).toEqual([]);
  });
});

describe('searchStops', () => {
  it('finds a stop by the code on its sign, with or without "#"', () => {
    expect(ids('1465')).toEqual(['RICHCHE2']);
    expect(ids('#1465')).toEqual(['RICHCHE2']);
  });

  it('puts an exact code before longer codes that start with it', () => {
    expect(ids('141')).toEqual(['ALUMHAL1']);
    expect(ids('146')).toEqual(['RICHCHE1', 'RICHCHE2']);
    expect(ids('1086')).toEqual(['KINGRICH']);
    const codes = buildStopIndex([stop('LONG', '1410', 'Aaa'), stop('EXACT', '141', 'Zzz')]);
    expect(searchStops(codes, '141').map((s) => s.stop_id)).toEqual(['EXACT', 'LONG']);
  });

  it('matches words of the name in any order, each as a prefix', () => {
    expect(ids('cheapside rich')).toEqual(['RICHCHE1', 'RICHCHE2']);
    expect(ids('st james')).toEqual(['RICHJAM1']);
    expect(ids('st. JAMES')).toEqual(['RICHJAM1']);
    expect(ids('oxford and grace')).toEqual(['OXFOGRAC']);
    expect(ids('western lambton')).toEqual(['WESTLAM2']);
  });

  it('needs every word typed to match', () => {
    expect(ids('richmond oxford')).toEqual([]);
    expect(ids('cheapsidex')).toEqual([]);
  });

  it('uses each word of the name once, whatever order the words are typed in', () => {
    // "Richmond at Cheapside" has one word starting "ri", so "rich ri" must not match it.
    expect(ids('rich ri')).toEqual([]);
    const road = buildStopIndex([stop('X', null, 'Rich Road')]);
    expect(searchStops(road, 'r ri').map((s) => s.stop_id)).toEqual(['X']);
    expect(searchStops(road, 'ri r').map((s) => s.stop_id)).toEqual(['X']);
    expect(searchStops(road, 'r r r')).toEqual([]);
  });

  it('ranks names starting with the first word above names that only contain it', () => {
    expect(ids('richmond')).toEqual(['RICHCHE1', 'RICHCHE2', 'RICHJAM1', 'KINGRICH']);
  });

  it('finds stops without a code by name, and never by an empty code', () => {
    expect(ids('dundas florence')).toEqual(['TDUNFLO1']);
    expect(ids('temp')).toEqual(['TDUNFLO1']);
  });

  it('returns nothing for an empty query and respects the limit', () => {
    expect(ids('')).toEqual([]);
    expect(ids('  #  ')).toEqual([]);
    expect(ids('richmond', 2)).toEqual(['RICHCHE1', 'RICHCHE2']);
    expect(ids('richmond', 0)).toEqual([]);
  });

  it('breaks ties by name, then stop ID', () => {
    const twins = buildStopIndex([
      stop('B', '2', 'Same Name'),
      stop('A', '1', 'Same Name'),
      stop('C', '3', 'Another Same'),
    ]);
    expect(searchStops(twins, 'same').map((s) => s.stop_id)).toEqual(['A', 'B', 'C']);
  });
});
