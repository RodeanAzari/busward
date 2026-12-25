// The demo data file's text. The server gives the device, schedule item and commute random
// UUIDs, so each one is replaced by a fixed UUID numbered in order of first appearance: the
// file then depends only on the fixture, the code and `generated_at`. Pure.

import { DemoData } from '@busward/shared';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** The n-th stable id (n ≥ 1): a valid version-4 UUID, so `z.uuid()` accepts it. */
export const stableId = (n: number): string =>
  `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

/** Replace every UUID in `text` with a stable one, the same UUID always mapping the same way. */
export function remapIds(text: string): string {
  const seen = new Map<string, string>();
  return text.replace(UUID, (id) => {
    const key = id.toLowerCase();
    let to = seen.get(key);
    if (to === undefined) seen.set(key, (to = stableId(seen.size + 1)));
    return to;
  });
}

/** The file contents: validated, IDs remapped, two-space JSON with a final newline. */
export function serializeDemo(data: DemoData): string {
  const text = remapIds(JSON.stringify(DemoData.parse(data), null, 2));
  return `${JSON.stringify(DemoData.parse(JSON.parse(text)), null, 2)}\n`;
}
