import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { DemoData } from '@busward/shared';
import { freshTestPool, testDatabaseUrl } from '../db/test-db.ts';
import { DEMO_DATA_FILE, generateDemo, type GenerateResult } from './generate.ts';
import { remapIds, serializeDemo, stableId } from './serialize.ts';

// The demo data the app bundles (CLAUDE.md §2.4 #13, §12.1) must be what the real server says
// for a real capture, must not go stale silently when server code changes, and must carry no
// secret or identifier from the run that made it.

const A = '3f2a1c4e-9b7d-4e21-8c3a-0d5e6f7a8b9c';
const B = 'b1e2d3c4-a5f6-4789-9abc-def012345678';

describe('remapIds', () => {
  it('maps each UUID to a stable one in order of first appearance, the same one every time', () => {
    expect(remapIds(`${B} ${A} ${B} ${A.toUpperCase()}`)).toBe(
      `${stableId(1)} ${stableId(2)} ${stableId(1)} ${stableId(2)}`,
    );
  });
  it('leaves text without UUIDs alone', () => {
    expect(remapIds('route 02 trip 2314261 at 2026-11-30T23:47:14Z')).toBe(
      'route 02 trip 2314261 at 2026-11-30T23:47:14Z',
    );
  });
  it('gives valid version-4 UUIDs', () => {
    expect(stableId(255)).toBe('00000000-0000-4000-8000-0000000000ff');
  });
});

/** The document without the one field allowed to differ between runs. */
const sansGeneratedAt = (d: DemoData) => ({
  ...d,
  source: { ...d.source, generated_at: '' },
});

describe.skipIf(testDatabaseUrl === undefined)(
  'demo data generation (Postgres, fixture ltc/2026-11-30)',
  { timeout: 120_000 },
  () => {
    let run1: GenerateResult;
    let run2: GenerateResult;
    let text1: string;
    let doc: DemoData;

    async function generate(at: string): Promise<GenerateResult> {
      const pool = await freshTestPool();
      try {
        return await generateDemo({ pool, generatedAt: Temporal.Instant.from(at) });
      } finally {
        await pool.end();
      }
    }

    beforeAll(async () => {
      run1 = await generate('2026-12-01T12:00:00Z');
      run2 = await generate('2026-12-02T08:30:00Z');
      text1 = serializeDemo(run1.data);
      doc = DemoData.parse(JSON.parse(text1));
    }, 120_000);

    it('the committed file parses and equals a fresh generation apart from generated_at', () => {
      // If this fails after a server change, run `pnpm demo:generate` and commit the file.
      const committed = DemoData.parse(JSON.parse(readFileSync(DEMO_DATA_FILE, 'utf8')));
      expect(sansGeneratedAt(committed)).toEqual(sansGeneratedAt(doc));
    });

    it('two runs give the same file apart from generated_at (IDs included)', () => {
      const doc2 = DemoData.parse(JSON.parse(serializeDemo(run2.data)));
      expect(doc2.source.generated_at).toBe('2026-12-02T08:30:00Z');
      expect(sansGeneratedAt(doc2)).toEqual(sansGeneratedAt(doc));
      // The server's own IDs differ between runs; the file's do not.
      expect(run2.deviceId).not.toBe(run1.deviceId);
    });

    it('holds no device secret, push token or server-issued ID', () => {
      expect(run1.secret.length).toBeGreaterThan(20);
      for (const leaked of [run1.secret, run1.deviceId, 'ExponentPushToken', 'authorization']) {
        expect(text1).not.toContain(leaked);
      }
      expect(JSON.stringify(run1.data)).not.toContain(run1.secret);
    });

    it('frames are 30 s polls in time order, anchored at the first', () => {
      const at = doc.frames.map((f) => Temporal.Instant.from(f.at).epochMilliseconds);
      expect(at.length).toBe(11); // 23:47:14Z to 23:52:14Z every 30 s
      for (let i = 1; i < at.length; i++) expect((at[i] ?? 0) - (at[i - 1] ?? 0)).toBe(30_000);
      expect(doc.anchor).toBe(doc.frames[0]?.at);
      expect(doc.source.captured_at).toBe('2026-11-30T23:47:14Z');
    });

    it('shows a full sequence: heads-up at the first poll, leave now at the last, with a backup', () => {
      // As the matched "on time" replay: route 02 trip 2314261 leaves DUNDADE2 at 19:03 Toronto
      // on time in every snapshot; walk 10, so leave_at 18:52:00 is 4:46 after the first poll
      // (heads-up) and has passed at the 18:52:14 poll (leave now).
      expect(doc.messages.map((m) => `${m.at} ${m.kind}`)).toEqual([
        '2026-11-30T23:47:14Z heads_up',
        '2026-11-30T23:52:14Z leave_now',
      ]);
      expect(doc.messages[0]?.title).toBe('Leave in 5 min');
      expect(doc.messages[1]?.body).toMatch(
        /^Route 2 in 11 min from Dundas at Adelaide WB · backup /,
      );
      const out = (i: number) => doc.frames[i]?.today.commutes.find((c) => c.kind === 'outbound');
      expect(out(0)?.primary?.legs[0]).toMatchObject({
        trip_id: '2314261',
        from_stop_id: 'DUNDADE2',
      });
      expect(out(0)?.backup).not.toBeNull();
      expect(out(0)?.monitor?.phase).toBe('HEADS_UP_SENT');
      expect(out(10)?.monitor?.phase).toBe('LEAVE_SENT');
      expect(out(0)?.monitor?.forecast.primary.time_source).toBe('live');
    });

    it('keeps only the stops the commute uses, with departures for home and campus', () => {
      const ids = doc.stops.stops.map((s) => s.stop_id).sort();
      expect(ids).toContain('DUNDADE2');
      const campus = doc.frames[0]?.today.commutes[0]?.primary?.legs.at(-1)?.to_stop_id;
      for (const f of doc.frames) {
        expect(Object.keys(f.departures).sort()).toEqual(['DUNDADE2', campus].sort());
      }
      // The rest are the stops on the bus's way, so "Where's my bus" can name each one.
      const onTheWay = doc.frames.flatMap((f) =>
        Object.values(f.vehicles).flatMap((v) => (v.progress?.stops ?? []).map((s) => s.stop_id)),
      );
      expect(ids).toEqual([...new Set(['DUNDADE2', campus, ...onTheWay])].sort());
    });

    it('replays the real bus on the map: on its trip, nearer each time, no longer than it was', () => {
      // LTC's Vehicle Positions in the same capture had a bus on 2314261 in every snapshot, 20
      // stops before DUNDADE2 at the first poll and 15 at the last.
      const seen = doc.frames.map((f) => f.vehicles['2314261']);
      for (const v of seen) {
        expect(v?.vehicle?.status).toBe('on_this_trip');
        expect(v?.vehicle?.age_seconds).toBeLessThanOrEqual(120);
      }
      const away = seen.map((v) => v?.progress?.stops_away ?? NaN);
      expect(away[0]).toBe(20);
      expect(away.at(-1)).toBe(15);
      expect(away).toEqual([...away].sort((a, b) => b - a));
      // The backup's bus was still on the trip before, and must say so.
      expect(doc.frames[0]?.vehicles['2314226']?.vehicle?.status).toBe('finishing_previous_trip');
    });

    it('has a route, and no live claim, for every bus the map can show', () => {
      const last = doc.frames.at(-1)?.today.commutes ?? [];
      const options = last.flatMap((c) => [
        ...(c.primary ? [c.primary] : []),
        ...(c.backup ? [c.backup.option] : []),
        ...c.next,
        ...(c.last_bus ? [c.last_bus] : []),
      ]);
      const buses = [...new Set(options.map((o) => o.legs[0]?.trip_id ?? ''))].sort();
      expect(buses.length).toBeGreaterThan(2);
      expect(Object.keys(doc.trips).sort()).toEqual(buses);
      for (const t of Object.values(doc.trips)) {
        expect(t.trip?.path.length).toBeGreaterThan(1);
        expect(t.vehicle).toBeNull();
        expect(t.progress?.departure?.live).toBe(false);
      }
    });
  },
);
