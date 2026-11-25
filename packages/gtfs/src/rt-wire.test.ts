import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import { describe, expect, it } from 'vitest';
import { filterEntities, splitFields } from './rt-wire.ts';

const { FeedMessage, FeedEntity } = GtfsRealtimeBindings.transit_realtime;

function entity(id: string, routeId: string): Uint8Array {
  // protobufjs returns a Node Buffer; compare as plain bytes.
  return new Uint8Array(
    FeedEntity.encode({ id, tripUpdate: { trip: { tripId: `t${id}`, routeId } } }).finish(),
  );
}

function varint(n: number): number[] {
  const out: number[] = [];
  while (n >= 0x80) {
    out.push((n % 0x80) | 0x80);
    n = Math.floor(n / 0x80);
  }
  out.push(n);
  return out;
}

/** tag + length + bytes for a length-delimited field. */
function lenField(field: number, payload: Uint8Array): Uint8Array {
  if (payload.length > 127) throw new Error('test helper handles short payloads only');
  return new Uint8Array([(field << 3) | 2, payload.length, ...payload]);
}

const header = new Uint8Array(
  FeedMessage.encode({ header: { gtfsRealtimeVersion: '2.0', timestamp: 1795568220 } }).finish(),
);

function feed(...entities: Uint8Array[]): Uint8Array {
  return new Uint8Array([...header, ...entities.flatMap((e) => [...lenField(2, e)])]);
}

const isRoute = (r: string) => (e: Uint8Array) =>
  FeedEntity.decode(e).tripUpdate?.trip.routeId === r;

describe('filterEntities', () => {
  it('keeps the header and the chosen entities, in order', () => {
    const out = filterEntities(
      feed(entity('1', '02'), entity('2', '10'), entity('3', '02')),
      isRoute('02'),
    );
    expect(out.kept).toBe(2);
    expect(out.total).toBe(3);
    expect(out.bytes).toEqual(feed(entity('1', '02'), entity('3', '02')));
    const decoded = FeedMessage.decode(out.bytes);
    expect(decoded.header.gtfsRealtimeVersion).toBe('2.0');
    expect(decoded.entity.map((e) => e.id)).toEqual(['1', '3']);
  });

  it('copies fields the bindings do not know, byte for byte', () => {
    // Field 99 = varint 7 inside the entity: not in the GTFS-RT schema.
    const withUnknown = new Uint8Array([...entity('1', '02'), ...varint(99 << 3), 7]);
    const out = filterEntities(feed(withUnknown), () => true);
    expect(out.bytes).toEqual(feed(withUnknown));
  });

  it('keeps unknown top-level fields (extensions) untouched', () => {
    // Field 1000 (the GTFS-RT extension range) = varint 5.
    const extField = new Uint8Array([...varint(1000 << 3), 5]);
    const input = new Uint8Array([...feed(entity('1', '10')), ...extField]);
    const out = filterEntities(input, () => false);
    expect(out.bytes).toEqual(new Uint8Array([...header, ...extField]));
  });

  it('handles a feed with no entities', () => {
    expect(filterEntities(header, () => true)).toEqual({ bytes: header, kept: 0, total: 0 });
  });
});

describe('splitFields', () => {
  it('rejects a truncated message instead of returning part of it', () => {
    const full = feed(entity('1', '02'));
    expect(() => splitFields(full.subarray(0, full.length - 1))).toThrow(/runs past the end/);
  });

  it('rejects a truncated varint', () => {
    expect(() => splitFields(new Uint8Array([0x10, 0x80]))).toThrow(/truncated varint/);
  });

  it('rejects field number 0 and unsupported wire types', () => {
    expect(() => splitFields(new Uint8Array([0x00, 0x01]))).toThrow(/field number 0/);
    expect(() => splitFields(new Uint8Array([(3 << 3) | 3]))).toThrow(/wire type 3/);
  });

  it('measures every supported wire type correctly', () => {
    const bytes = new Uint8Array([
      (1 << 3) | 0,
      0xac,
      0x02, // varint 300
      (2 << 3) | 1,
      1,
      2,
      3,
      4,
      5,
      6,
      7,
      8, // fixed64
      (3 << 3) | 5,
      1,
      2,
      3,
      4, // fixed32
      (4 << 3) | 2,
      2,
      9,
      9, // length-delimited
    ]);
    expect(splitFields(bytes).map((f) => [f.field, f.start, f.end])).toEqual([
      [1, 0, 3],
      [2, 3, 12],
      [3, 12, 17],
      [4, 17, 21],
    ]);
  });
});
