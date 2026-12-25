import { describe, expect, it } from 'vitest';
import { DemoData } from './demo.ts';

// The demo bundle is checked once, when the app loads it; a bad file must fail loudly there.
const base = {
  version: 3,
  source: {
    fixture: 'ltc/2026-11-30',
    captured_at: '2026-11-30T23:47:14Z',
    generated_at: '2026-12-01T17:00:00Z',
  },
  anchor: '2026-11-30T23:47:14Z',
  places: { places: [] },
  schedule: { items: [] },
  settings: {},
  stops: { stops: [] },
  frames: [],
  messages: [],
};

/** The top-level fields the parse complained about. */
const rejected = (doc: unknown) => {
  const r = DemoData.safeParse(doc);
  return r.success ? [] : [...new Set(r.error.issues.map((i) => String(i.path[0])))];
};

describe('DemoData', () => {
  it('rejects a bundle with no frames (nothing to show)', () => {
    expect(rejected(base)).toContain('frames');
  });

  it('rejects another version, so an old app never misreads new data', () => {
    expect(rejected({ ...base, version: 2 })).toContain('version');
    expect(rejected(base)).not.toContain('version');
  });

  it('rejects an anchor that is not an instant', () => {
    expect(rejected({ ...base, anchor: '2026-11-30' })).toContain('anchor');
    expect(rejected(base)).not.toContain('anchor');
  });
});
