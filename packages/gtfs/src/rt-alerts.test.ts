import { readFileSync } from 'node:fs';
import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import { describe, expect, it } from 'vitest';
import { alertsFor, decodeAlerts, isActive } from './rt-alerts.ts';
import { RealtimeFeedError } from './rt.ts';

const { FeedMessage } = GtfsRealtimeBindings.transit_realtime;

// Real alerts for routes 02, 04, 10, 17 at 2026-11-26T00:33:30Z.
const REAL = decodeAlerts(
  new Uint8Array(
    readFileSync(
      new URL(
        '../../../data/fixtures/ltc/2026-11-25/rt/2026-11-26T00-33-41Z/alerts.pb',
        import.meta.url,
      ),
    ),
  ),
);
const at = (iso: string) => Temporal.Instant.from(iso);
const byId = (id: string) => {
  const a = REAL.alerts.find((x) => x.id === id);
  if (a === undefined) throw new Error(`fixture has no alert ${id}`);
  return a;
};

describe('decodeAlerts on a real snapshot', () => {
  it('reads every alert, rejecting none', () => {
    expect(REAL.timestamp.toString()).toBe('2026-11-26T00:33:30Z');
    expect(REAL.alerts).toHaveLength(26);
    expect(REAL.rejected).toBe(0);
  });

  it("treats LTC's year-3000 end as open-ended and normalises CRLF text", () => {
    // 57141: start 2026-09-08T16:57Z, end 32503698000; description uses \r\n.
    const a = byId('57141');
    expect(a.periods.map((p) => [p.start?.toString(), p.end])).toEqual([
      ['2026-09-08T16:57:00Z', null],
    ]);
    expect(a.header).toBe('STOP CLOSURE');
    expect(a.description).not.toContain('\r');
    expect(
      a.description.startsWith('The following stops will be closed:\nHighbury at Dundas NB'),
    ).toBe(true);
    expect(a).toMatchObject({
      effect: 'STOP_MOVED',
      cause: 'CONSTRUCTION',
      routeIds: ['10'],
      stopIds: ['HIGBDUN1'],
    });
  });

  it('lists each route and stop once, sorted', () => {
    // 57173 names route 04 at two stops.
    expect(byId('57173')).toMatchObject({ routeIds: ['04'], stopIds: ['OXFOHIG4', 'OXFOROE2'] });
  });
});

describe('isActive and alertsFor', () => {
  // 62161 (route 04, REDUCED_SERVICE): start 1795650780 = 23:53:00Z, end 1795654080 = 00:48:00Z.
  const a = byId('62161');

  it('is active from its start (inclusive) until its end (exclusive)', () => {
    expect(isActive(a, at('2026-11-25T23:52:59Z'))).toBe(false);
    expect(isActive(a, at('2026-11-25T23:53:00Z'))).toBe(true);
    expect(isActive(a, at('2026-11-26T00:47:59Z'))).toBe(true);
    expect(isActive(a, at('2026-11-26T00:48:00Z'))).toBe(false);
  });

  it('an alert with no periods is always active (GTFS-RT)', () => {
    expect(isActive({ ...a, periods: [] }, at('2030-01-01T00:00:00Z'))).toBe(true);
  });

  it("returns only active alerts on the user's routes", () => {
    const now = at('2026-11-26T00:33:30Z');
    const for02 = alertsFor(REAL, new Set(['02']), now).map((x) => x.id);
    // Route 02's alerts in this snapshot, all open-ended and already started.
    expect(for02.sort()).toEqual(['55421', '59552', '59834', '61189', '61190', '61421', '61423']);
    expect(alertsFor(REAL, new Set(['04']), now).map((x) => x.id)).toContain('62161');
    expect(
      alertsFor(REAL, new Set(['04']), at('2026-11-26T00:48:00Z')).map((x) => x.id),
    ).not.toContain('62161');
    expect(alertsFor(REAL, new Set(['99']), now)).toEqual([]);
    expect(alertsFor(REAL, new Set(), now)).toEqual([]);
  });
});

describe('decodeAlerts validation', () => {
  const encode = (msg: Record<string, unknown>) =>
    new Uint8Array(FeedMessage.encode(FeedMessage.fromObject(msg)).finish());
  const header = { gtfsRealtimeVersion: '2.0', timestamp: 1795653210 };
  const alert = (over: Record<string, unknown> = {}) => ({
    id: '1',
    alert: {
      activePeriod: [{ start: 1795650780, end: 1795654080 }],
      informedEntity: [{ routeId: '04' }],
      effect: 'REDUCED_SERVICE',
      headerText: { translation: [{ text: 'Reduced service', language: 'en' }] },
      ...over,
    },
  });

  it('rejects bytes that are not a FeedMessage, or a bad header', () => {
    expect(() => decodeAlerts(new Uint8Array([0xff, 0xff]))).toThrow(RealtimeFeedError);
    expect(() => decodeAlerts(encode({ header: { ...header, timestamp: 0 }, entity: [] }))).toThrow(
      RealtimeFeedError,
    );
  });

  it('drops an alert that names no route or stop (it cannot be filtered to anyone)', () => {
    const f = decodeAlerts(encode({ header, entity: [alert({ informedEntity: [] })] }));
    expect(f).toMatchObject({ alerts: [], rejected: 1 });
  });

  it('drops an alert with an implausible period', () => {
    const f = decodeAlerts(encode({ header, entity: [alert({ activePeriod: [{ start: 5 }] })] }));
    expect(f.rejected).toBe(1);
  });

  it('caps very long text', () => {
    const long = 'x'.repeat(10_000);
    const f = decodeAlerts(
      encode({
        header,
        entity: [alert({ descriptionText: { translation: [{ text: long, language: 'en' }] } })],
      }),
    );
    expect(f.alerts[0]?.description).toHaveLength(4000);
  });
});
