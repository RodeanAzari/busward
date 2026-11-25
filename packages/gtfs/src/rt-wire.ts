// Top-level protobuf wire splitting for a GTFS-realtime FeedMessage.
// Re-encoding a decoded message is not guaranteed to reproduce LTC's bytes (field order,
// encodings), so to keep fixtures exactly as sent we cut the message at the wire level and copy
// kept fields byte for byte.

const ENTITY_FIELD = 2; // FeedMessage.entity

interface WireField {
  field: number;
  start: number; // first byte of the tag
  end: number; // one past the last byte of the value
  payload: Uint8Array | null; // value bytes for length-delimited fields
}

function readVarint(buf: Uint8Array, pos: number): [value: number, next: number] {
  let value = 0;
  let scale = 1;
  for (let i = pos; i < buf.length && i < pos + 10; i++) {
    const b = buf[i] ?? 0;
    value += (b & 0x7f) * scale;
    if ((b & 0x80) === 0) {
      if (value > Number.MAX_SAFE_INTEGER) throw new Error('protobuf: varint too large');
      return [value, i + 1];
    }
    scale *= 128;
  }
  throw new Error(`protobuf: truncated varint at byte ${String(pos)}`);
}

/** Split a message into its top-level fields. Throws on malformed or truncated input. */
export function splitFields(buf: Uint8Array): WireField[] {
  const out: WireField[] = [];
  let pos = 0;
  while (pos < buf.length) {
    const start = pos;
    const [tag, afterTag] = readVarint(buf, pos);
    const field = Math.floor(tag / 8);
    const wireType = tag % 8;
    if (field === 0) throw new Error(`protobuf: field number 0 at byte ${String(start)}`);
    let end: number;
    let payload: Uint8Array | null = null;
    switch (wireType) {
      case 0:
        end = readVarint(buf, afterTag)[1];
        break;
      case 1:
        end = afterTag + 8;
        break;
      case 2: {
        const [len, afterLen] = readVarint(buf, afterTag);
        end = afterLen + len;
        payload = buf.subarray(afterLen, end);
        break;
      }
      case 5:
        end = afterTag + 4;
        break;
      default:
        throw new Error(
          `protobuf: unsupported wire type ${String(wireType)} at byte ${String(start)}`,
        );
    }
    if (end > buf.length)
      throw new Error(`protobuf: field at byte ${String(start)} runs past the end`);
    out.push({ field, start, end, payload });
    pos = end;
  }
  return out;
}

/**
 * Copy a FeedMessage keeping only the entities `keep` accepts. The header and any other
 * top-level fields are copied unchanged, as are the kept entities' bytes.
 */
export function filterEntities(
  feed: Uint8Array,
  keep: (entity: Uint8Array) => boolean,
): { bytes: Uint8Array; kept: number; total: number } {
  const parts: Uint8Array[] = [];
  let kept = 0;
  let total = 0;
  for (const f of splitFields(feed)) {
    if (f.field === ENTITY_FIELD && f.payload !== null) {
      total++;
      if (!keep(f.payload)) continue;
      kept++;
    }
    parts.push(feed.subarray(f.start, f.end));
  }
  const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    bytes.set(p, at);
    at += p.length;
  }
  return { bytes, kept, total };
}
