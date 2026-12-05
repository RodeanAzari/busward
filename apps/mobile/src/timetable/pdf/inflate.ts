import { Inflate } from 'fflate';
import { PdfError } from './syntax';

// FlateDecode (zlib) for PDF streams, through fflate's streaming inflater (pure JS; it reads
// bytes and returns bytes, nothing else). The input is fed in small pieces so that a
// decompression bomb is stopped once the shared budget runs out, instead of after it has filled
// the phone's memory (CLAUDE.md §10.5).

const PIECE = 16 * 1024;

/** How many decompressed bytes the whole file may still produce. */
export interface Budget {
  left: number;
}

/** Inflate a zlib (or raw deflate) stream, charging its output to `budget`. Throws PdfError. */
export function inflate(data: Uint8Array, budget: Budget): Uint8Array {
  // A zlib header is two bytes: CMF (method 8) and FLG with (CMF*256 + FLG) % 31 == 0. The
  // trailing checksum is not checked; some producers get it wrong and the text is still fine.
  const b0 = data[0] ?? 0;
  const b1 = data[1] ?? 0;
  const zlib = (b0 & 0x0f) === 8 && (b0 * 256 + b1) % 31 === 0;
  const body = zlib ? data.subarray(2) : data;

  const parts: Uint8Array[] = [];
  let size = 0;
  const inflater = new Inflate((chunk) => {
    size += chunk.length;
    if (size > budget.left) throw new PdfError('too much decompressed data');
    parts.push(chunk);
  });
  try {
    for (let i = 0; i < body.length; i += PIECE) {
      inflater.push(body.subarray(i, i + PIECE), i + PIECE >= body.length);
    }
    if (body.length === 0) inflater.push(body, true);
  } catch (e) {
    if (e instanceof PdfError) throw e;
    // A stream cut short or damaged: keep what came out before the damage.
    if (size === 0) throw new PdfError('bad compressed stream');
  }
  budget.left -= size;
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
