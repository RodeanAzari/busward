import { strToU8, unzipSync, zipSync } from 'fflate';
import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import { describe, expect, it } from 'vitest';
import { entityRoutes, trimRealtime, trimStaticZip } from './trim.ts';

const { FeedEntity, FeedMessage } = GtfsRealtimeBindings.transit_realtime;

// Minimal rows in the shape of LTC's real files (column order, padded times, CRLF).
const FEED: Record<string, string> = {
  'agency.txt': 'agency_id,agency_name\r\nLTC,London Transit\r\n',
  'calendar.txt': 'service_id,monday,start_date,end_date\r\n2,1,20261129,20270206\r\n',
  'calendar_dates.txt': 'service_id,date,exception_type\r\n2,20261225,2\r\n',
  'feed_info.txt': 'feed_publisher_name,feed_start_date\r\nLondon Transit,20261129\r\n',
  'routes.txt': 'route_id,route_short_name\r\n02,02\r\n10,10\r\n13,13\r\n',
  'trips.txt':
    'route_id,service_id,trip_id,shape_id\r\n02,2,T1,S2\r\n10,2,T2,S10\r\n13,2,T3,S13\r\n',
  'stop_times.txt':
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence\r\n' +
    'T1, 6:04:00, 6:04:00,A,1\r\nT1, 6:10:00, 6:10:00,B,2\r\n' +
    'T2, 7:00:00, 7:00:00,C,1\r\nT2, 7:05:00, 7:05:00,B,2\r\n' +
    'T3,25:39:00,25:39:00,D,1\r\n',
  'stops.txt':
    'stop_id,stop_name,parent_station\r\n' +
    'A,"Richmond at Cheapside, NB",\r\nB,Western,P\r\nC,Elsewhere,\r\nD,Late stop,\r\nP,Western station,\r\n',
  'shapes.txt':
    'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\r\nS2,43,-81,1\r\nS10,43,-81,1\r\n',
  'transfers.txt': 'from_stop_id,to_stop_id,transfer_type\r\nA,B,2\r\nB,C,2\r\n',
};

function zip(files: Record<string, string>): Uint8Array {
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
}

// ignoreBOM keeps a leading BOM visible (the default decoder strips it).
const utf8 = new TextDecoder('utf-8', { ignoreBOM: true });

function without(files: Record<string, string>, ...names: string[]): Record<string, string> {
  return Object.fromEntries(Object.entries(files).filter(([k]) => !names.includes(k)));
}

function read(trimmed: Uint8Array): Record<string, string> {
  return Object.fromEntries(
    Object.entries(unzipSync(trimmed)).map(([k, v]) => [k, utf8.decode(v)]),
  );
}

const keep = (...r: string[]) => new Set(r);

describe('trimStaticZip', () => {
  const out = read(trimStaticZip(zip(FEED), keep('02', '13')).zip);

  it('keeps the chosen routes and their trips, stop_times and shapes, lines unchanged', () => {
    expect(out['routes.txt']).toBe('route_id,route_short_name\r\n02,02\r\n13,13\r\n');
    expect(out['trips.txt']).toBe(
      'route_id,service_id,trip_id,shape_id\r\n02,2,T1,S2\r\n13,2,T3,S13\r\n',
    );
    expect(out['stop_times.txt']).toBe(
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence\r\n' +
        'T1, 6:04:00, 6:04:00,A,1\r\nT1, 6:10:00, 6:10:00,B,2\r\nT3,25:39:00,25:39:00,D,1\r\n',
    );
    expect(out['shapes.txt']).toBe(
      'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\r\nS2,43,-81,1\r\n',
    );
  });

  it('keeps stops the kept trips serve, plus their parent stations, and nothing else', () => {
    expect(out['stops.txt']).toBe(
      'stop_id,stop_name,parent_station\r\n' +
        'A,"Richmond at Cheapside, NB",\r\nB,Western,P\r\nD,Late stop,\r\nP,Western station,\r\n',
    );
  });

  it('keeps a transfer only when both of its stops are kept', () => {
    expect(out['transfers.txt']).toBe('from_stop_id,to_stop_id,transfer_type\r\nA,B,2\r\n');
  });

  it('keeps calendars and feed metadata whole (holiday exceptions included)', () => {
    for (const name of ['agency.txt', 'calendar.txt', 'calendar_dates.txt', 'feed_info.txt']) {
      expect(out[name]).toBe(FEED[name]);
    }
  });

  it('gives identical bytes on every run', () => {
    expect(trimStaticZip(zip(FEED), keep('02')).zip).toEqual(
      trimStaticZip(zip(FEED), keep('02')).zip,
    );
  });

  it('reports kept and total rows per file', () => {
    const { counts } = trimStaticZip(zip(FEED), keep('02'));
    expect(counts['stop_times.txt']).toEqual({ kept: 2, total: 5 });
    expect(counts['calendar_dates.txt']).toEqual({ kept: 1, total: 1 });
  });

  it('preserves a byte order mark', () => {
    const bom = { ...FEED, 'routes.txt': '﻿' + (FEED['routes.txt'] ?? '') };
    expect(read(trimStaticZip(zip(bom), keep('02')).zip)['routes.txt']).toBe(
      '﻿route_id,route_short_name\r\n02,02\r\n',
    );
  });

  it('refuses a route the feed does not have (a typo would give an empty fixture)', () => {
    expect(() => trimStaticZip(zip(FEED), keep('02', '99'))).toThrow(/routes not in feed: 99/);
  });

  it('refuses a file it has no rule for, so new feed files are noticed', () => {
    expect(() =>
      trimStaticZip(zip({ ...FEED, 'frequencies.txt': 'trip_id\r\nT1\r\n' }), keep('02')),
    ).toThrow(/no trim rule for frequencies.txt/);
  });

  it('refuses a feed missing a required file or column', () => {
    expect(() => trimStaticZip(zip(without(FEED, 'stops.txt')), keep('02'))).toThrow(
      /stops.txt is missing/,
    );
    const badTrips = { ...FEED, 'trips.txt': 'route_id,service_id\r\n02,2\r\n' };
    expect(() => trimStaticZip(zip(badTrips), keep('02'))).toThrow(
      /trips.txt: missing column trip_id/,
    );
  });

  it('works without the optional shapes and transfers files', () => {
    expect(
      Object.keys(
        read(trimStaticZip(zip(without(FEED, 'shapes.txt', 'transfers.txt')), keep('02')).zip),
      ),
    ).not.toContain('shapes.txt');
  });
});

const bytes = (m: Uint8Array) => new Uint8Array(m);

describe('entityRoutes', () => {
  it('reads the route of a trip update, a vehicle, and every route an alert names', () => {
    const tu = bytes(
      FeedEntity.encode({ id: '1', tripUpdate: { trip: { routeId: '02' } } }).finish(),
    );
    const vp = bytes(FeedEntity.encode({ id: '2', vehicle: { trip: { routeId: '13' } } }).finish());
    const alert = bytes(
      FeedEntity.encode({
        id: '3',
        alert: { informedEntity: [{ routeId: '10', stopId: 'A' }, { trip: { routeId: '02' } }] },
      }).finish(),
    );
    const noTrip = bytes(
      FeedEntity.encode({ id: '4', vehicle: { vehicle: { id: 'bus' } } }).finish(),
    );
    expect(entityRoutes(tu)).toEqual(['02']);
    expect(entityRoutes(vp)).toEqual(['13']);
    expect(entityRoutes(alert)).toEqual(['10', '02']);
    expect(entityRoutes(noTrip)).toEqual([]);
  });
});

describe('trimRealtime', () => {
  it('keeps entities on the chosen routes, drops the rest, and keeps the header', () => {
    const feed = bytes(
      FeedMessage.encode({
        header: { gtfsRealtimeVersion: '2.0', timestamp: 1795568220 },
        entity: [
          { id: 'a', tripUpdate: { trip: { routeId: '02' } } },
          { id: 'b', tripUpdate: { trip: { routeId: '10' } } },
          { id: 'c', alert: { informedEntity: [{ routeId: '10' }, { routeId: '13' }] } },
        ],
      }).finish(),
    );
    const out = trimRealtime(feed, keep('02', '13'));
    expect([out.kept, out.total]).toEqual([2, 3]);
    const decoded = FeedMessage.decode(out.bytes);
    expect(decoded.entity.map((e) => e.id)).toEqual(['a', 'c']);
    expect(Number(decoded.header.timestamp)).toBe(1795568220);
  });
});
